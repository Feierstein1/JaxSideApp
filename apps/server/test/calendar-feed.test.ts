import { beforeEach, describe, expect, it } from 'vitest';
import { localDate } from '@jax/shared';
import { POST as feedPOST } from '@/app/api/v1/admin/event-imports/feed/route';
import { POST as detailPOST } from '@/app/api/v1/events/[id]/route';
import { createSession } from '@/server/auth/sessions';
import { db } from '@/server/db';
import { feedToRows, fetchFeed, isPrivateAddress } from '@/server/events/calendar-feed';
import { approveImport, stageEvents } from '@/server/events/import';
import { readBoundaryFile } from '@/server/location/boundary-file';
import { importServiceArea } from '@/server/location/service-area';
import { adminHeaders } from './admin-helpers';
import { relaxBurstLimits, resetDb } from './db-helpers';
import { callRoute as call, type AnyHandler as H } from './route-call';
import { createTestUser } from './user-factory';

// D289: public calendar feeds, and never posting sales links.

const DAY = 86_400_000;
const ymd = (n: number) => localDate(new Date(Date.now() + n * DAY)).replaceAll('-', '');
const ics = (...events: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n');
const vevent = (summary: string, day: number, extra = '') =>
  [
    'BEGIN:VEVENT',
    `SUMMARY:${summary}`,
    `DTSTART;TZID=America/New_York:${ymd(day)}T180000`,
    `DTEND;TZID=America/New_York:${ymd(day)}T200000`,
    'LOCATION:Riverfront Park\\, 1 Main St\\, Jacksonville\\, FL',
    'GEO:30.3274;-81.6588',
    'DESCRIPTION:Bring a chair\\nand a friend. This line is long enough that it is\r\n  folded.',
    extra,
    'END:VEVENT',
  ]
    .filter(Boolean)
    .join('\r\n');
const OPTS = {
  sourceName: 'City of Jacksonville',
  sourceUrl: 'https://www.coj.net/calendar',
  category: 'community' as const,
  free: true,
  setting: 'mixed' as const,
};
const reading = {
  latitude: 30.3274,
  longitude: -81.6588,
  accuracyMeters: 10,
  timestamp: Date.now() - 2_000,
};
let admin: Record<string, string>;
let adminId: string;

beforeEach(async () => {
  await resetDb();
  await relaxBurstLimits();
  await importServiceArea(db, readBoundaryFile());
  const a = await createTestUser('boss', { role: 'ADMIN' });
  adminId = a.id;
  admin = await adminHeaders(a.id);
});

describe('reading a calendar feed (D289)', () => {
  it('reads upcoming events, unfolds lines and skips all-day, past and far-off ones', () => {
    const feed = ics(
      vevent('Block party', 5, 'URL:https://www.coj.net/e/1'),
      vevent('Last week', -7),
      vevent('Next year', 300),
      ['BEGIN:VEVENT', 'SUMMARY:All day', `DTSTART;VALUE=DATE:${ymd(4)}`, 'END:VEVENT'].join(
        '\r\n',
      ),
    );
    const { rows, notes } = feedToRows(feed, OPTS);
    expect(rows).toHaveLength(1);
    const e = rows[0]!.data;
    expect(e).toMatchObject({
      title: 'Block party',
      venueName: 'Riverfront Park',
      latitude: 30.3274,
      free: true,
      sourceUrl: 'https://www.coj.net/e/1',
      linkUrl: null,
    });
    expect(e.sessions[0]).toMatchObject({ start: '18:00', end: '20:00' });
    expect(e.description).toContain('Bring a chair\nand a friend');
    expect(notes.join()).toContain('All day');
  });

  it('never keeps a sales link, and a paid event shows no outside link in the app', async () => {
    const { rows } = feedToRows(ics(vevent('Big show', 6, 'URL:https://tickets.example.com/buy')), {
      ...OPTS,
      free: false,
    });
    expect(rows[0]!.data.linkUrl).toBeNull();
    await stageEvents('t', rows);
    const staged = await db.eventImport.findFirstOrThrow();
    const eventId = await approveImport(adminId, staged.id);
    const viewer = await createTestUser('viewer', { emailVerifiedAt: new Date() });
    const token = (await createSession(viewer.id, 'MOBILE')).token;
    const d = await call(detailPOST as H, 'POST', { token, id: eventId, body: { reading } });
    expect(d.body.event.listedBy).toEqual({ source: 'City of Jacksonville', url: null });
    expect(d.body.event.link).toBeNull();
  });

  it('keeps the credit link on a free event', async () => {
    const { rows } = feedToRows(ics(vevent('Free night', 6, 'URL:https://www.coj.net/e/2')), OPTS);
    await stageEvents('t', rows);
    const eventId = await approveImport(adminId, (await db.eventImport.findFirstOrThrow()).id);
    const viewer = await createTestUser('viewer2', { emailVerifiedAt: new Date() });
    const token = (await createSession(viewer.id, 'MOBILE')).token;
    const d = await call(detailPOST as H, 'POST', { token, id: eventId, body: { reading } });
    expect(d.body.event.listedBy.url).toBe('https://www.coj.net/e/2');
  });
});

describe('fetching a feed safely (D289)', () => {
  // 🔒 An admin address can't be used to look inside our own network.
  it('refuses private, local and non-https addresses', async () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '172.20.1.1',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      'fd00::1',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    for (const u of [
      'http://example.com/a.ics',
      'https://127.0.0.1/a.ics',
      'https://169.254.169.254/latest',
      'https://user:pw@example.com/a.ics',
      'https://example.com:8443/a.ics',
      'nonsense',
    ]) {
      await expect(fetchFeed(u), u).rejects.toMatchObject({ status: 400 });
    }
  });

  it('only admins can read a feed', async () => {
    const u = await createTestUser('regular', { emailVerifiedAt: new Date() });
    const token = (await createSession(u.id, 'MOBILE')).token;
    const body = {
      batch: 'x y',
      url: 'https://example.com/a.ics',
      sourceName: 'Some city',
      category: 'community',
      setting: 'mixed',
      free: true,
    };
    const r = await call(feedPOST as H, 'POST', { token, body });
    expect([401, 403]).toContain(r.status);
    const bad = await call(feedPOST as H, 'POST', {
      headers: admin,
      body: { ...body, url: 'https://127.0.0.1/a.ics' },
    });
    expect(bad.status).toBe(400);
  });
});
