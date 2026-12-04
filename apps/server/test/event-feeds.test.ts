import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localDate } from '@jax/shared';
import { POST as feedPOST } from '@/app/api/v1/admin/event-imports/feed/route';
import { POST as actionPOST } from '@/app/api/v1/admin/event-imports/feeds/[id]/route';
import { db } from '@/server/db';
import * as feedMod from '@/server/events/calendar-feed';
import { readBoundaryFile } from '@/server/location/boundary-file';
import { importServiceArea } from '@/server/location/service-area';
import { adminHeaders } from './admin-helpers';
import { relaxBurstLimits, resetDb } from './db-helpers';
import { callRoute as call, type AnyHandler as H } from './route-call';
import { createTestUser } from './user-factory';

// D290: saved feeds, read again every day.

const DAY = 86_400_000;
const ymd = (n: number) => localDate(new Date(Date.now() + n * DAY)).replaceAll('-', '');
const vevent = (title: string, day: number) =>
  [
    'BEGIN:VEVENT',
    `SUMMARY:${title}`,
    `DTSTART;TZID=America/New_York:${ymd(day)}T180000`,
    `DTEND;TZID=America/New_York:${ymd(day)}T200000`,
    'LOCATION:Riverfront Park, 1 Main St',
    'GEO:30.3274;-81.6588',
    'END:VEVENT',
  ].join('\r\n');
const ics = (...e: string[]) => ['BEGIN:VCALENDAR', ...e, 'END:VCALENDAR'].join('\r\n');
const URL_ = 'https://cal.example.org/feed.ics';
const body = (over: Record<string, unknown> = {}) => ({
  batch: 'City calendar',
  url: URL_,
  sourceName: 'City of Jacksonville',
  category: 'community',
  setting: 'mixed',
  free: true,
  repeatDaily: true,
  ...over,
});

vi.mock('node:dns/promises', () => ({ lookup: async () => [{ address: '93.184.216.34' }] }));

let admin: Record<string, string>;
let feedText = '';
let feedDown = false;

beforeEach(async () => {
  await resetDb();
  await relaxBurstLimits();
  await importServiceArea(db, readBoundaryFile());
  admin = await adminHeaders((await createTestUser('boss', { role: 'ADMIN' })).id);
  // no real network: the feed is whatever this test says it is
  feedDown = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (feedDown) throw new Error('down');
      return new Response(feedText);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('saved calendar feeds (D290)', () => {
  it('saves a feed and stages its events; a later run only adds the new ones', async () => {
    feedText = ics(vevent('Market day', 3), vevent('Beach cleanup', 4));
    const r = await call(feedPOST as H, 'POST', { headers: admin, body: body() });
    expect(r.status, r.raw).toBe(201);
    const feed = await db.eventFeed.findFirstOrThrow();
    expect(feed).toMatchObject({ enabled: true, autoApprove: false, lastAdded: 2, failures: 0 });
    expect(await db.eventImport.count()).toBe(2);

    feedText = ics(vevent('Market day', 3), vevent('Beach cleanup', 4), vevent('Fireworks', 5));
    const again = await call(actionPOST as H, 'POST', {
      headers: admin,
      id: feed.id,
      body: { action: 'run' },
    });
    expect(again.body).toMatchObject({ added: 1, error: null });
    expect(await db.eventImport.count()).toBe(3);
  });

  it('approves clean events by itself only when switched on', async () => {
    feedText = ics(vevent('Market day', 3), vevent('Beach cleanup', 4));
    await call(feedPOST as H, 'POST', { headers: admin, body: body({ autoApprove: true }) });
    expect(
      await db.event.count({ where: { status: 'APPROVED', sourceName: 'City of Jacksonville' } }),
    ).toBe(2);
  });

  it('the daily job reads feeds that are due, skips ones read lately or turned off', async () => {
    feedText = ics(vevent('Market day', 3));
    await call(feedPOST as H, 'POST', { headers: admin, body: body() });
    const feed = await db.eventFeed.findFirstOrThrow();
    feedText = ics(vevent('Market day', 3), vevent('New one', 6));
    expect((await feedMod.refreshDueFeeds()).feeds).toBe(0); // read a moment ago
    await db.eventFeed.update({
      where: { id: feed.id },
      data: { lastRunAt: new Date(Date.now() - 2 * DAY) },
    });
    expect(await feedMod.refreshDueFeeds()).toMatchObject({ feeds: 1, added: 1 });
    await db.eventFeed.update({
      where: { id: feed.id },
      data: { lastRunAt: new Date(Date.now() - 2 * DAY), enabled: false },
    });
    expect((await feedMod.refreshDueFeeds()).feeds).toBe(0);
  });

  it('turns a feed off after five failures in a row, and keeps the error', async () => {
    feedText = ics(vevent('Market day', 3));
    await call(feedPOST as H, 'POST', { headers: admin, body: body() });
    feedDown = true;
    for (let i = 0; i < 5; i++) {
      const f = await db.eventFeed.findFirstOrThrow();
      await feedMod.refreshFeed(f);
    }
    const f = await db.eventFeed.findFirstOrThrow();
    expect(f).toMatchObject({ enabled: false, failures: 5 });
    expect(f.lastError).toBeTruthy();
  });

  // 🔒 Only admins can save, run or delete feeds.
  it('refuses everyone who is not an admin', async () => {
    feedText = ics(vevent('Market day', 3));
    await call(feedPOST as H, 'POST', { headers: admin, body: body() });
    const feed = await db.eventFeed.findFirstOrThrow();
    const r = await call(actionPOST as H, 'POST', { id: feed.id, body: { action: 'delete' } });
    expect([401, 403]).toContain(r.status);
    expect(await db.eventFeed.count()).toBe(1);
    const del = await call(actionPOST as H, 'POST', {
      headers: admin,
      id: feed.id,
      body: { action: 'delete' },
    });
    expect(del.status).toBe(200);
    expect(await db.eventFeed.count()).toBe(0);
  });
});
