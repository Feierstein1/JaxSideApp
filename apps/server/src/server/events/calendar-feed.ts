import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { addDays, localDate, localTime, type EventCategory } from '@jax/shared';
import type { EventFeed } from '@/generated/prisma/client';
import { db } from '../db';
import { ApiError } from '../http';
import { logger } from '../logger';
import { approveAllClean, stageEvents, type StagedRow, type StageResult } from './import';

/*
 * D289: public calendars. Cities, libraries, parks and venues publish their events as an
 * iCalendar (.ics) feed. An admin gives the feed's address; the events go to the same review
 * list as an uploaded CSV. Nothing is posted until approved, and no ticket or sales link is
 * ever copied (the credit link shows on free events only).
 */

export const FEED_MAX_BYTES = 2_000_000;
export const FEED_DAYS_AHEAD = 150;

/** True for addresses that are not on the public internet (blocks looking inside our network). */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    return (
      v === '::1' ||
      v === '::' ||
      v.startsWith('fc') ||
      v.startsWith('fd') ||
      v.startsWith('fe80') ||
      v.startsWith('::ffff:')
    );
  }
  const [a, b] = ip.split('.').map(Number) as [number, number];
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/** Fetches a public https feed (admin-only): no private addresses, no redirects, size-capped. */
export async function fetchFeed(url: string): Promise<string> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new ApiError(400, 'BAD_FEED', 'That isn’t a web address.');
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) {
    throw new ApiError(400, 'BAD_FEED', 'The feed address must start with https://');
  }
  const addrs = isIP(u.hostname)
    ? [{ address: u.hostname }]
    : await lookup(u.hostname, { all: true }).catch(() => []);
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) {
    throw new ApiError(400, 'BAD_FEED', 'That address can’t be fetched.');
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await fetch(u, {
      redirect: 'error',
      signal: ctl.signal,
      headers: { accept: 'text/calendar' },
    });
    if (!res.ok) throw new ApiError(400, 'BAD_FEED', `The feed answered ${res.status}.`);
    const text = await res.text();
    if (text.length > FEED_MAX_BYTES) throw new ApiError(400, 'BAD_FEED', 'The feed is too large.');
    return text;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(400, 'BAD_FEED', 'Couldn’t read the feed.');
  } finally {
    clearTimeout(timer);
  }
}

interface RawEvent {
  props: Map<string, { value: string; params: string }>;
}

const unescapeText = (s: string) =>
  s
    .replace(/\\n/gi, '\n')
    .replace(/\\([,;\\])/g, '$1')
    .trim();

/** Reads the VEVENT blocks of an iCalendar file (folded lines, parameters, escapes). */
export function readIcs(text: string): RawEvent[] {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .replace(/\n[ \t]/g, '')
    .split('\n');
  const events: RawEvent[] = [];
  let cur: RawEvent | null = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = { props: new Map() };
    else if (line === 'END:VEVENT') {
      if (cur) events.push(cur);
      cur = null;
    } else if (cur) {
      const i = line.indexOf(':');
      if (i < 1) continue;
      const [name, ...params] = line.slice(0, i).split(';');
      if (!cur.props.has(name!.toUpperCase())) {
        cur.props.set(name!.toUpperCase(), { value: line.slice(i + 1), params: params.join(';') });
      }
    }
  }
  return events;
}

/** A DTSTART/DTEND value as a Jacksonville date and time; null for all-day or unreadable. */
function when(p?: { value: string; params: string }): { date: string; time: string } | null {
  if (!p || /VALUE=DATE(?!-)/.test(p.params)) return null;
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z?)$/.exec(p.value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, , z] = m;
  if (z) {
    const at = new Date(Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!));
    return { date: localDate(at), time: localTime(at) };
  }
  // A local time (TZID or floating): Jacksonville's clock, like the other Eastern feeds.
  return { date: `${y}-${mo}-${d}`, time: `${h}:${mi}` };
}

export interface FeedOptions {
  sourceName: string;
  /** The feed's public page, used when an event has no page of its own. */
  sourceUrl: string | null;
  category: EventCategory;
  free: boolean;
  setting: 'indoor' | 'outdoor' | 'mixed';
}

/** Turns a feed's upcoming events into review rows (no links to buy anything are kept). */
export function feedToRows(
  ics: string,
  o: FeedOptions,
  now = new Date(),
): { rows: StagedRow[]; notes: string[] } {
  const today = localDate(now);
  const last = addDays(today, FEED_DAYS_AHEAD);
  const rows: StagedRow[] = [];
  const notes: string[] = [];
  for (const { props } of readIcs(ics)) {
    const title = unescapeText(props.get('SUMMARY')?.value ?? '');
    const start = when(props.get('DTSTART'));
    if (!title || !start) {
      if (title) notes.push(`“${title}”: all-day or no time, skipped`);
      continue;
    }
    if (start.date < today || start.date > last) continue;
    if (props.has('RRULE')) notes.push(`“${title}” repeats; only its first date was read`);
    const end = when(props.get('DTEND'));
    const location = unescapeText(props.get('LOCATION')?.value ?? '');
    const parts = location
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    const geo = props.get('GEO')?.value.split(';').map(Number);
    const url = props.get('URL')?.value.trim();
    rows.push({
      problems: [],
      data: {
        title: title.slice(0, 100),
        description: unescapeText(props.get('DESCRIPTION')?.value ?? '').slice(0, 2000) || title,
        category: o.category,
        setting: o.setting,
        free: o.free,
        adultsOnly: false,
        familyFriendly: false,
        venueName: parts.length > 1 ? parts[0]!.slice(0, 120) : undefined,
        address: location ? location.slice(0, 300) : undefined,
        latitude: geo && geo.length === 2 && geo.every(Number.isFinite) ? geo[0] : undefined,
        longitude: geo && geo.length === 2 && geo.every(Number.isFinite) ? geo[1] : undefined,
        sessions: [
          {
            date: start.date,
            start: start.time,
            end: end && end.date === start.date ? end.time : addHoursTo(start.time),
          },
        ],
        linkUrl: null,
        linkLabel: null,
        sourceName: o.sourceName,
        sourceUrl: url && /^https:\/\/\S+$/.test(url) && url.length <= 500 ? url : o.sourceUrl,
      },
    });
  }
  return { rows, notes };
}

function addHoursTo(time: string) {
  const [h, m] = time.split(':').map(Number);
  return `${String(((h ?? 0) + 2) % 24).padStart(2, '0')}:${String(m ?? 0).padStart(2, '0')}`;
}

/** Fetches a feed and puts its upcoming events on the review list. */
export async function importFeed(batch: string, url: string, o: FeedOptions): Promise<StageResult> {
  const { rows, notes } = feedToRows(await fetchFeed(url), o);
  if (!rows.length) {
    throw new ApiError(400, 'NO_EVENTS', 'No upcoming events found in that feed.');
  }
  return stageEvents(batch, rows, notes);
}

// ───────────────────────────── D290: saved feeds, read every day ─────────────────────────────

/** Runs in a row that failed before a feed turns itself off. */
export const FEED_MAX_FAILURES = 5;
/** A feed is read again once this many hours have passed. */
export const FEED_REFRESH_HOURS = 20;
/** Clean events one feed may approve by itself in one run. */
const AUTO_APPROVE_PER_RUN = 120;

/** Reads one saved feed now. Never throws: the result is kept on the feed for the admin. */
export async function refreshFeed(feed: EventFeed, now = new Date()) {
  try {
    const result = await importFeed(feed.name, feed.url, {
      sourceName: feed.sourceName,
      sourceUrl: feed.sourceUrl,
      category: feed.category as EventCategory,
      free: feed.free,
      setting: feed.setting as 'indoor' | 'outdoor' | 'mixed',
    });
    let approved = 0;
    if (feed.autoApprove) {
      for (let done = 0; done < AUTO_APPROVE_PER_RUN;) {
        const r = await approveAllClean(feed.createdById, feed.name);
        approved += r.approved;
        done += r.approved + r.failed;
        if (r.approved + r.failed === 0 || r.approved === 0) break;
      }
    }
    await db.eventFeed.update({
      where: { id: feed.id },
      data: { lastRunAt: now, lastAdded: result.added, lastError: null, failures: 0 },
    });
    return { added: result.added, approved, error: null as string | null };
  } catch (e) {
    const message = (e instanceof ApiError ? e.message : 'Couldn’t read the feed').slice(0, 300);
    // "No upcoming events" is a quiet calendar, not a broken feed.
    const quiet = e instanceof ApiError && e.code === 'NO_EVENTS';
    const failures = quiet ? 0 : feed.failures + 1;
    await db.eventFeed.update({
      where: { id: feed.id },
      data: {
        lastRunAt: now,
        lastAdded: 0,
        lastError: message,
        failures,
        enabled: failures >= FEED_MAX_FAILURES ? false : feed.enabled,
      },
    });
    logger.warn({ feed: feed.id, message }, 'event feed failed');
    return { added: 0, approved: 0, error: message };
  }
}

/** The daily job: reads every turned-on feed that hasn't been read in the last day. */
export async function refreshDueFeeds(now = new Date()) {
  const due = await db.eventFeed.findMany({
    where: {
      enabled: true,
      OR: [
        { lastRunAt: null },
        { lastRunAt: { lt: new Date(now.getTime() - FEED_REFRESH_HOURS * 3_600_000) } },
      ],
    },
    orderBy: { createdAt: 'asc' },
  });
  const out = { feeds: due.length, added: 0, approved: 0, failed: 0 };
  for (const feed of due) {
    const r = await refreshFeed(feed, now);
    out.added += r.added;
    out.approved += r.approved;
    if (r.error) out.failed++;
  }
  return out;
}

export const listFeeds = () => db.eventFeed.findMany({ orderBy: { createdAt: 'asc' } });
