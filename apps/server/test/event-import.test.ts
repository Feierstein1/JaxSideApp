import { beforeEach, describe, expect, it } from 'vitest';
import { localDate } from '@jax/shared';
import { POST as approveAllPOST } from '@/app/api/v1/admin/event-imports/approve-all/route';
import { POST as decidePOST } from '@/app/api/v1/admin/event-imports/[id]/route';
import { POST as uploadPOST } from '@/app/api/v1/admin/event-imports/route';
import { POST as detailPOST } from '@/app/api/v1/events/[id]/route';
import { createSession } from '@/server/auth/sessions';
import { db } from '@/server/db';
import { parseCsv } from '@/server/events/import';
import { readBoundaryFile } from '@/server/location/boundary-file';
import { importServiceArea } from '@/server/location/service-area';
import { adminHeaders } from './admin-helpers';
import { relaxBurstLimits, resetDb } from './db-helpers';
import { callRoute as call, type AnyHandler as H } from './route-call';
import { createTestUser } from './user-factory';

// D283: events JaxSide lists from public information.

const DAY = 86_400_000;
const inDays = (n: number) => localDate(new Date(Date.now() + n * DAY));
const HEAD =
  'title,description,category,date,start,end,venue,address,free,price,setting,source_name,source_url,latitude,longitude';
const reading = {
  latitude: 30.3274,
  longitude: -81.6588,
  accuracyMeters: 10,
  timestamp: Date.now() - 2_000,
};
let admin: Record<string, string>;

beforeEach(async () => {
  await resetDb();
  await relaxBurstLimits();
  await importServiceArea(db, readBoundaryFile());
  admin = await adminHeaders((await createTestUser('boss', { role: 'ADMIN' })).id);
});

const upload = (csv: string, headers = admin) =>
  call(uploadPOST as H, 'POST', { headers, body: { batch: 'Visit Jax test', csv } });

const csvOf = (...rows: string[]) => [HEAD, ...rows].join('\n');
const goodRow = (title = 'Free concert, on the lawn', d = inDays(5)) =>
  `"${title}","Live music, bring a chair.",Music,${d},18:00,21:00,Riverfront Park,,yes,,outdoor,City of Jacksonville,https://www.coj.net/events,30.3274,-81.6588`;

describe('reading a list (D283)', () => {
  it('reads quoted commas, doubled quotes and line breaks', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi""\nthere"\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nthere'],
    ]);
  });
});

describe('event import (D283)', () => {
  it('stages a list, then approving makes a live event credited to its source', async () => {
    const r = await upload(csvOf(goodRow()));
    expect(r.status, r.raw).toBe(201);
    expect(r.body).toMatchObject({ added: 1, withProblems: 0 });
    const row = await db.eventImport.findFirstOrThrow();
    expect(await db.event.count()).toBe(0); // nothing is live yet

    const ok = await call(decidePOST as H, 'POST', {
      headers: admin,
      id: row.id,
      body: { decision: 'approve' },
    });
    expect(ok.status, ok.raw).toBe(200);
    const ev = await db.event.findUniqueOrThrow({ where: { id: ok.body.eventId } });
    expect(ev).toMatchObject({
      status: 'APPROVED',
      hostKind: 'COMMUNITY',
      sourceName: 'City of Jacksonville',
      sourceUrl: 'https://www.coj.net/events',
    });

    // the app shows who it came from
    const viewer = await createTestUser('viewer', { emailVerifiedAt: new Date() });
    const token = (await createSession(viewer.id, 'MOBILE')).token;
    const d = await call(detailPOST as H, 'POST', { token, id: ev.id, body: { reading } });
    expect(d.status, d.raw).toBe(200);
    expect(d.body.event.listedBy).toEqual({
      source: 'City of Jacksonville',
      url: 'https://www.coj.net/events',
    });
  });

  it('does not list the same event twice, even uploaded again', async () => {
    await upload(csvOf(goodRow()));
    const again = await upload(csvOf(goodRow()));
    expect(again.body).toMatchObject({ added: 0, skippedAlreadyListed: 1 });
    const row = await db.eventImport.findFirstOrThrow();
    await call(decidePOST as H, 'POST', {
      headers: admin,
      id: row.id,
      body: { decision: 'approve' },
    });
    const third = await upload(csvOf(goodRow()));
    expect(third.body.skippedAlreadyListed).toBe(1);
    expect(await db.event.count()).toBe(1);
  });

  it('puts rows for one event on separate dates into one event', async () => {
    await upload(
      csvOf(goodRow('Farmers market', inDays(3)), goodRow('Farmers market', inDays(10))),
    );
    const rows = await db.eventImport.findMany();
    expect(rows).toHaveLength(1);
    expect((rows[0]!.data as { sessions: unknown[] }).sessions).toHaveLength(2);
  });

  it('flags problems and refuses to approve them', async () => {
    const bad = `Odd one,Words,Karate,${inDays(4)},18:00,20:00,Somewhere,,yes,,outdoor,Some site,,30.3274,-81.6588`;
    const past = `Old news,Words,Music,2020-01-01,18:00,20:00,Somewhere,,yes,,outdoor,Some site,,30.3274,-81.6588`;
    const r = await upload(csvOf(bad, past));
    expect(r.body.withProblems).toBe(2);
    for (const row of await db.eventImport.findMany()) {
      expect((row.problems as string[]).length).toBeGreaterThan(0);
      const a = await call(decidePOST as H, 'POST', {
        headers: admin,
        id: row.id,
        body: { decision: 'approve' },
      });
      expect(a.status).toBe(400);
    }
    expect(await db.event.count()).toBe(0);
  });

  it('keeps a pin outside Duval from going live', async () => {
    const far = `Far away,Words,Music,${inDays(4)},18:00,20:00,St Augustine,,yes,,outdoor,Some site,,29.8947,-81.3145`;
    await upload(csvOf(far));
    const row = await db.eventImport.findFirstOrThrow();
    const a = await call(decidePOST as H, 'POST', {
      headers: admin,
      id: row.id,
      body: { decision: 'approve' },
    });
    expect(a.status).toBe(400);
    expect(await db.event.count()).toBe(0);
    expect((await db.eventImport.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'PENDING',
    );
  });

  it('warns about a look-alike and leaves it out of approve-all', async () => {
    await upload(csvOf(goodRow('Jazz night', inDays(6))));
    const first = await db.eventImport.findFirstOrThrow();
    await call(decidePOST as H, 'POST', {
      headers: admin,
      id: first.id,
      body: { decision: 'approve' },
    });
    // same title and day at another venue: a different key, but it looks the same
    await upload(
      csvOf(
        goodRow('Jazz night', inDays(6)).replace('Riverfront Park', 'Another Park'),
        goodRow('Fresh event', inDays(7)),
      ),
    );
    const rows = await db.eventImport.findMany({ where: { status: 'PENDING' } });
    expect(rows.filter((r) => r.similarToId)).toHaveLength(1);
    const all = await call(approveAllPOST as H, 'POST', { headers: admin, body: {} });
    expect(all.body).toMatchObject({ approved: 1, failed: 0, left: 1 });
  });

  it('turning one down creates nothing', async () => {
    await upload(csvOf(goodRow()));
    const row = await db.eventImport.findFirstOrThrow();
    const r = await call(decidePOST as H, 'POST', {
      headers: admin,
      id: row.id,
      body: { decision: 'reject' },
    });
    expect(r.status).toBe(200);
    expect(await db.event.count()).toBe(0);
    const again = await call(decidePOST as H, 'POST', {
      headers: admin,
      id: row.id,
      body: { decision: 'approve' },
    });
    expect(again.status).toBe(409);
  });

  // 🔒 Only an admin can add events this way.
  it('refuses everyone who is not an admin', async () => {
    const u = await createTestUser('regular', { emailVerifiedAt: new Date() });
    const token = (await createSession(u.id, 'MOBILE')).token;
    const r = await call(uploadPOST as H, 'POST', {
      token,
      body: { batch: 'x y', csv: csvOf(goodRow()) },
    });
    expect([401, 403]).toContain(r.status);
    const anon = await call(uploadPOST as H, 'POST', {
      body: { batch: 'x y', csv: csvOf(goodRow()) },
    });
    expect([401, 403]).toContain(anon.status);
    expect(await db.eventImport.count()).toBe(0);
  });
});
