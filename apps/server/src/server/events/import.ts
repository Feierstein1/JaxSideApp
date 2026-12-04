import { createHash } from 'node:crypto';
import {
  EVENT_CATEGORIES,
  EVENT_DESCRIPTION_MAX,
  eventInputSchema,
  sessionInstants,
  type EventCategory,
  type EventInput,
} from '@jax/shared';
import type { Prisma } from '@/generated/prisma/client';
import { db } from '../db';
import { ApiError } from '../http';
import { adminCreateEvent, geocodeAddress } from './admin';

/*
 * D288: events JaxSide lists itself from public information. The admin uploads a list (CSV);
 * every event lands in a review list (`EventImport`) and goes live only when approved, as a
 * community event credited to its source. Nothing is fetched from the web here: the list is
 * made by hand, from official calendars or feeds.
 */

export const IMPORT_CSV_MAX_CHARS = 1_000_000;
export const IMPORT_EVENTS_MAX = 1000;
/** Approve-all does at most this many at a time (each may look up an address). */
export const IMPORT_APPROVE_ALL_MAX = 40;

/** A staged event: the event's fields plus where it came from. */
export interface StagedEvent {
  title: string;
  description: string;
  category: EventCategory;
  setting: 'indoor' | 'outdoor' | 'mixed';
  free: boolean;
  priceText?: string;
  adultsOnly: boolean;
  familyFriendly: boolean;
  venueName?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  sessions: { date: string; start: string; end: string }[];
  linkUrl: string | null;
  linkLabel: string | null;
  sourceName: string;
  sourceUrl: string | null;
}

// ───────────────────────────── CSV ─────────────────────────────

/** A small CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.startsWith('﻿') ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

const norm = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

const YES = new Set(['y', 'yes', 'true', '1', 'free']);
const NO = new Set(['n', 'no', 'false', '0', 'paid']);

const CATEGORY_BY_NAME = new Map<string, EventCategory>(
  (Object.entries(EVENT_CATEGORIES) as [EventCategory, string][]).flatMap(([k, label]) => [
    [norm(k), k],
    [norm(label), k],
  ]),
);

/** The same event listed twice, or twice in one upload, has the same key. */
export function importKeyOf(e: Pick<StagedEvent, 'title' | 'sessions' | 'venueName' | 'address'>) {
  const first = [...e.sessions].sort((a, b) => a.date.localeCompare(b.date))[0]?.date ?? '';
  const where = norm(e.venueName ?? e.address ?? '');
  return createHash('sha256')
    .update(`${norm(e.title)}|${first}|${where}`)
    .digest('hex')
    .slice(0, 40);
}

function addHours(time: string, hours: number) {
  const [h, m] = time.split(':').map(Number);
  return `${String((h! + hours) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export interface StagedRow {
  data: StagedEvent;
  problems: string[];
}

/** Reads the list into events (rows with the same title and venue become one event's dates). */
export function readEventList(csv: string): { events: StagedRow[]; rowErrors: string[] } {
  const table = parseCsv(csv);
  if (table.length < 2) throw new ApiError(400, 'EMPTY_LIST', 'The list has no rows.');
  const head = table[0]!.map(norm);
  const col = (name: string) => head.indexOf(name);
  for (const need of ['title', 'date', 'start', 'source_name']) {
    if (col(need) < 0)
      throw new ApiError(400, 'MISSING_COLUMN', `The list needs a "${need}" column.`);
  }
  const get = (r: string[], name: string) => (col(name) < 0 ? '' : (r[col(name)] ?? '').trim());
  const groups = new Map<string, StagedRow>();
  const rowErrors: string[] = [];
  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    const title = get(r, 'title');
    const date = get(r, 'date');
    const start = get(r, 'start');
    if (!title) return void rowErrors.push(`Row ${line}: no title`);
    const end = get(r, 'end') || (start ? addHours(start, 3) : '');
    const key = `${norm(title)}|${norm(get(r, 'venue') || get(r, 'address'))}`;
    let g = groups.get(key);
    if (!g) {
      const problems: string[] = [];
      const catRaw = get(r, 'category');
      const category = CATEGORY_BY_NAME.get(norm(catRaw));
      const price = get(r, 'price');
      const freeRaw = get(r, 'free').toLowerCase();
      const free = YES.has(freeRaw) || (!NO.has(freeRaw) && !price);
      const setting = get(r, 'setting').toLowerCase();
      const lat = get(r, 'latitude');
      const lng = get(r, 'longitude');
      const sourceUrl = get(r, 'source_url');
      const description = get(r, 'description');
      g = {
        data: {
          title,
          description: description.slice(0, EVENT_DESCRIPTION_MAX) || title,
          // an unknown name stays as typed, so the event check reports it
          category: category ?? (catRaw as EventCategory),
          setting: setting === 'indoor' || setting === 'outdoor' ? setting : 'mixed',
          free,
          priceText: free ? undefined : price || undefined,
          adultsOnly: YES.has(get(r, 'adults_only').toLowerCase()),
          familyFriendly: YES.has(get(r, 'family_friendly').toLowerCase()),
          venueName: get(r, 'venue') || undefined,
          address: get(r, 'address') || undefined,
          latitude: lat ? Number(lat) : undefined,
          longitude: lng ? Number(lng) : undefined,
          sessions: [],
          // D289: JaxSide never posts ticket or sales links for events it lists itself.
          linkUrl: null,
          linkLabel: null,
          sourceName: get(r, 'source_name'),
          sourceUrl: sourceUrl || null,
        },
        problems,
      };
      groups.set(key, g);
    }
    g.data.sessions.push({ date, start, end });
  });
  return { events: [...groups.values()], rowErrors };
}

/** Checks a staged event the way the event form would (with a stand-in pin if it has none yet). */
export function problemsOf(e: StagedEvent, now = new Date()): string[] {
  const problems: string[] = [];
  if (e.sourceName.trim().length < 2) problems.push('No source name (the credit)');
  if (e.sourceName.length > 100) problems.push('Source name is too long');
  if (e.sourceUrl && !/^https:\/\/\S+$/.test(e.sourceUrl))
    problems.push('Source link must start with https://');
  if (e.sourceUrl && e.sourceUrl.length > 500) problems.push('Source link is too long');
  if (!e.venueName && !e.address && e.latitude === undefined) {
    problems.push('Needs a venue or address (or coordinates)');
  }
  if ((e.latitude === undefined) !== (e.longitude === undefined) || Number.isNaN(e.latitude)) {
    problems.push('Latitude and longitude must both be numbers');
  }
  const parsed = eventInputSchema.safeParse(toInput(e, { latitude: 30.33, longitude: -81.65 }));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push(`${issue.path.join('.') || 'event'}: ${issue.message}`);
    }
  } else {
    const ends = parsed.data.sessions.map((s) => sessionInstants(s).endsAt.getTime());
    if (Math.max(...ends) < now.getTime()) problems.push('Already over');
  }
  return problems;
}

function toInput(e: StagedEvent, pin?: { latitude: number; longitude: number }): EventInput {
  return {
    title: e.title,
    description: e.description,
    category: e.category,
    hostKind: 'community',
    setting: e.setting,
    free: e.free,
    priceText: e.free ? undefined : e.priceText,
    adultsOnly: e.adultsOnly,
    familyFriendly: e.familyFriendly,
    venueName: e.venueName,
    address: e.address,
    latitude: e.latitude ?? pin?.latitude,
    longitude: e.longitude ?? pin?.longitude,
    sessions: e.sessions,
    linkUrl: e.linkUrl,
    linkLabel: e.linkLabel,
  };
}

// ───────────────────────────── Staging ─────────────────────────────

/** A live event that looks like the same one: same title, within half a day of the first date. */
async function similarEvent(e: StagedEvent) {
  const first = [...e.sessions].sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!first) return null;
  const at = sessionInstants(first).startsAt.getTime();
  const hit = await db.event.findFirst({
    where: {
      title: { equals: e.title, mode: 'insensitive' },
      status: { in: ['APPROVED', 'IN_REVIEW', 'CANCELLED'] },
      firstStartsAt: { gte: new Date(at - 12 * 3_600_000), lte: new Date(at + 12 * 3_600_000) },
    },
    select: { id: true },
  });
  return hit?.id ?? null;
}

export interface StageResult {
  added: number;
  skippedAlreadyListed: number;
  withProblems: number;
  rowErrors: string[];
}

export async function stageEventImport(batch: string, csv: string): Promise<StageResult> {
  const { events, rowErrors } = readEventList(csv);
  return stageEvents(batch, events, rowErrors);
}

/** Puts read events on the review list (shared by the CSV and calendar-feed imports). */
export async function stageEvents(
  batch: string,
  events: StagedRow[],
  rowErrors: string[] = [],
): Promise<StageResult> {
  if (events.length > IMPORT_EVENTS_MAX) {
    throw new ApiError(400, 'TOO_MANY', `At most ${IMPORT_EVENTS_MAX} events per upload.`);
  }
  const result: StageResult = { added: 0, skippedAlreadyListed: 0, withProblems: 0, rowErrors };
  for (const { data, problems: early } of events) {
    const key = importKeyOf(data);
    const [staged, live] = await Promise.all([
      db.eventImport.findUnique({ where: { importKey: key }, select: { id: true } }),
      db.event.findUnique({ where: { importKey: key }, select: { id: true } }),
    ]);
    if (staged || live) {
      result.skippedAlreadyListed++;
      continue;
    }
    const problems = [...early, ...problemsOf(data)];
    if (problems.length) result.withProblems++;
    await db.eventImport.create({
      data: {
        batch,
        data: data as unknown as Prisma.InputJsonValue,
        problems,
        importKey: key,
        similarToId: await similarEvent(data),
      },
    });
    result.added++;
  }
  return result;
}

// ───────────────────────────── Deciding ─────────────────────────────

/** The pin: given coordinates, else the one active place with the venue's name, else the address. */
async function resolvePin(e: StagedEvent) {
  if (e.latitude !== undefined && e.longitude !== undefined) {
    return { latitude: e.latitude, longitude: e.longitude } as const;
  }
  if (e.venueName) {
    const places = await db.businessPlace.findMany({
      where: { name: { equals: e.venueName, mode: 'insensitive' }, status: 'ACTIVE' },
      select: { id: true },
      take: 2,
    });
    if (places.length === 1) return { placeId: places[0]!.id } as const;
  }
  if (e.address) {
    const m = await geocodeAddress(e.address);
    if (m) return { latitude: m.latitude, longitude: m.longitude } as const;
  }
  return null;
}

/** Approves one staged event: it goes live at once, credited to its source. */
export async function approveImport(adminId: string, id: string) {
  const claimed = await db.eventImport.updateMany({
    where: { id, status: 'PENDING' },
    data: { status: 'APPROVED', decidedById: adminId, decidedAt: new Date() },
  });
  if (claimed.count !== 1) throw new ApiError(409, 'ALREADY_DECIDED', 'Someone decided it first.');
  const row = await db.eventImport.findUniqueOrThrow({ where: { id } });
  const data = row.data as unknown as StagedEvent;
  const undo = (problem: string) =>
    db.eventImport.update({
      where: { id },
      data: {
        status: 'PENDING',
        decidedById: null,
        decidedAt: null,
        problems: [...new Set([...((row.problems as string[]) ?? []), problem])],
      },
    });
  const blocking = problemsOf(data);
  if (blocking.length) {
    await undo(blocking[0]!);
    throw new ApiError(400, 'HAS_PROBLEMS', blocking[0]!);
  }
  if (await db.event.findUnique({ where: { importKey: row.importKey }, select: { id: true } })) {
    await db.eventImport.update({ where: { id }, data: { status: 'REJECTED' } });
    throw new ApiError(409, 'ALREADY_LISTED', 'That event is already listed.');
  }
  const pin = await resolvePin(data);
  if (!pin) {
    await undo('Couldn’t find the address on the map: add coordinates or fix the address');
    throw new ApiError(400, 'NO_PIN', 'Couldn’t find that address on the map.');
  }
  try {
    const input = eventInputSchema.parse({ ...toInput(data), ...pin });
    const eventId = await adminCreateEvent(adminId, input, new Date(), {
      sourceName: data.sourceName.trim(),
      sourceUrl: data.sourceUrl,
      importKey: row.importKey,
    });
    await db.eventImport.update({ where: { id }, data: { eventId } });
    return eventId;
  } catch (e) {
    await undo(e instanceof ApiError ? e.message : 'Couldn’t save it');
    throw e;
  }
}

export async function rejectImport(adminId: string, id: string) {
  const r = await db.eventImport.updateMany({
    where: { id, status: 'PENDING' },
    data: { status: 'REJECTED', decidedById: adminId, decidedAt: new Date() },
  });
  if (r.count !== 1) throw new ApiError(409, 'ALREADY_DECIDED', 'Someone decided it first.');
}

/** Approves the next batch of staged events that have no problems (and no look-alike). */
export async function approveAllClean(adminId: string, batch?: string) {
  const rows = await db.eventImport.findMany({
    where: {
      status: 'PENDING',
      similarToId: null,
      problems: { equals: [] },
      ...(batch ? { batch } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: IMPORT_APPROVE_ALL_MAX,
    select: { id: true },
  });
  let approved = 0;
  let failed = 0;
  for (const r of rows) {
    try {
      await approveImport(adminId, r.id);
      approved++;
    } catch {
      failed++;
    }
  }
  return { approved, failed, left: await db.eventImport.count({ where: { status: 'PENDING' } }) };
}

export async function listImports(status: 'PENDING' | 'APPROVED' | 'REJECTED' = 'PENDING') {
  const rows = await db.eventImport.findMany({
    where: { status },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 200,
  });
  const similar = await db.event.findMany({
    where: { id: { in: rows.flatMap((r) => (r.similarToId ? [r.similarToId] : [])) } },
    select: { id: true, title: true },
  });
  const byId = new Map(similar.map((s) => [s.id, s.title]));
  return {
    total: await db.eventImport.count({ where: { status } }),
    rows: rows.map((r) => ({
      id: r.id,
      batch: r.batch,
      data: r.data as unknown as StagedEvent,
      problems: r.problems as string[],
      similarTo: r.similarToId ? { id: r.similarToId, title: byId.get(r.similarToId) ?? '' } : null,
      eventId: r.eventId,
    })),
  };
}
