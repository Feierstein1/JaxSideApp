import { beforeEach, describe, expect, it } from 'vitest';
import { localDate } from '@jax/shared';
import { POST as decidePOST } from '@/app/api/v1/admin/event-requests/[id]/route';
import { POST as askPOST } from '@/app/api/v1/events/[id]/owner-request/route';
import { createSession } from '@/server/auth/sessions';
import { reviewQueue } from '@/server/admin/review-queue';
import { db } from '@/server/db';
import { readBoundaryFile } from '@/server/location/boundary-file';
import { importServiceArea } from '@/server/location/service-area';
import { adminHeaders } from './admin-helpers';
import { relaxBurstLimits, resetDb } from './db-helpers';
import { callRoute as call, type AnyHandler as H } from './route-call';
import { createTestUser } from './user-factory';

// D291: asking JaxSide to take down, or hand over, an event it listed itself.

const DAY = 86_400_000;
let admin: Record<string, string>;
let token: string;
let userId: string;
let listed: string;
let organizers: string;

async function makeEvent(title: string, source: string | null) {
  const e = await db.event.create({
    data: {
      status: 'APPROVED',
      title,
      description: 'Words',
      category: 'community',
      setting: 'OUTDOOR',
      free: true,
      latitude: 30.3274,
      longitude: -81.6588,
      sourceName: source,
      sessions: {
        create: [
          {
            startsAt: new Date(Date.now() + 3 * DAY),
            endsAt: new Date(Date.now() + 3 * DAY + 7_200_000),
          },
        ],
      },
    },
  });
  return e.id;
}

const ask = (id: string, over: Record<string, unknown> = {}, t = token) =>
  call(askPOST as H, 'POST', {
    token: t,
    id,
    body: { kind: 'remove', name: 'Pat Organizer', contactEmail: 'Pat@Example.org', ...over },
  });

beforeEach(async () => {
  await resetDb();
  await relaxBurstLimits();
  await importServiceArea(db, readBoundaryFile());
  admin = await adminHeaders((await createTestUser('boss', { role: 'ADMIN' })).id);
  const u = await createTestUser('pat', {
    emailVerifiedAt: new Date(),
    createdAt: new Date(Date.now() - 10 * DAY),
  });
  userId = u.id;
  token = (await createSession(u.id, 'MOBILE')).token;
  listed = await makeEvent('Park concert', 'City of Jacksonville');
  organizers = await makeEvent('Own event', null);
  void localDate;
});

describe('event take-down and take-over requests (D291)', () => {
  it('records the request and puts it in the review queue', async () => {
    const r = await ask(listed);
    expect(r.status, r.raw).toBe(201);
    const row = await db.eventOwnerRequest.findFirstOrThrow();
    expect(row).toMatchObject({
      kind: 'REMOVE',
      status: 'OPEN',
      userId,
      contactEmail: 'pat@example.org',
    });
    const q = await reviewQueue({ kind: 'eventRequest' });
    expect(q.rows.map((x) => x.title)).toEqual(['Park concert']);
  });

  it('only for events JaxSide listed itself, and only once per person', async () => {
    expect((await ask(organizers)).status).toBe(404); // an organizer's own event
    expect((await ask(listed)).status).toBe(201);
    expect((await ask(listed)).status).toBe(409);
    expect((await ask(listed, { kind: 'rubbish' })).status).toBe(400);
  });

  it('taking the event down removes it and wipes what the person typed', async () => {
    await ask(listed, { kind: 'claim', message: 'It is ours' });
    const row = await db.eventOwnerRequest.findFirstOrThrow();
    const r = await call(decidePOST as H, 'POST', {
      headers: admin,
      id: row.id,
      body: { decision: 'removeEvent' },
    });
    expect(r.status, r.raw).toBe(200);
    expect((await db.event.findUniqueOrThrow({ where: { id: listed } })).status).toBe('REMOVED');
    expect(await db.eventOwnerRequest.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: 'DONE',
      name: null,
      contactEmail: null,
      message: null,
    });
    const again = await call(decidePOST as H, 'POST', {
      headers: admin,
      id: row.id,
      body: { decision: 'done' },
    });
    expect(again.status).toBe(409);
  });

  it('turning one down leaves the event up', async () => {
    await ask(listed);
    const row = await db.eventOwnerRequest.findFirstOrThrow();
    await call(decidePOST as H, 'POST', { headers: admin, id: row.id, body: { decision: 'deny' } });
    expect((await db.event.findUniqueOrThrow({ where: { id: listed } })).status).toBe('APPROVED');
  });

  // 🔒 Nobody but an admin can take an event down this way, and a signed-out person can't ask.
  it('refuses non-admins deciding, and signed-out or unconfirmed people asking', async () => {
    await ask(listed);
    const row = await db.eventOwnerRequest.findFirstOrThrow();
    const r = await call(decidePOST as H, 'POST', {
      token,
      id: row.id,
      body: { decision: 'removeEvent' },
    });
    expect([401, 403]).toContain(r.status);
    expect((await db.event.findUniqueOrThrow({ where: { id: listed } })).status).toBe('APPROVED');
    const anon = await call(askPOST as H, 'POST', {
      id: listed,
      body: { kind: 'remove', name: 'Pat', contactEmail: 'p@example.org' },
    });
    expect(anon.status).toBe(401);
    const fresh = await createTestUser('unconfirmed', {});
    const t2 = (await createSession(fresh.id, 'MOBILE')).token;
    expect((await ask(listed, {}, t2)).status).toBeGreaterThanOrEqual(400);
  });
});
