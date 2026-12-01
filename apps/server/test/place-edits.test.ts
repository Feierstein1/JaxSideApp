import { beforeEach, describe, expect, it } from 'vitest';
import { POST as editPOST } from '@/app/api/v1/places/[id]/edit/route';
import { POST as decidePOST } from '@/app/api/v1/admin/place-edits/[id]/route';
import { createSession } from '@/server/auth/sessions';
import { invalidateConfigCache } from '@/server/config';
import { db } from '@/server/db';
import { importOsmPlaces, type OsmElement } from '@/server/directory/osm';
import { readBoundaryFile } from '@/server/location/boundary-file';
import { importServiceArea } from '@/server/location/service-area';
import { reviewQueue } from '@/server/admin/review-queue';
import { adminHeaders } from './admin-helpers';
import { relaxBurstLimits, resetDb } from './db-helpers';
import { callRoute as call, type AnyHandler as H } from './route-call';
import { createTestUser } from './user-factory';

// D276: people suggest edits to a place; only an admin approves them.

const SPOT = { latitude: 30.3149, longitude: -81.6853 };
const FAR = { latitude: 30.3249, longitude: -81.6853 }; // ~1.1 km: outside 528 yd
const CAFE: OsmElement = {
  type: 'node',
  id: 1,
  lat: 30.315,
  lon: -81.686,
  tags: { amenity: 'cafe', name: 'Old Cafe' },
};
const reading = (p = SPOT) => ({ ...p, accuracyMeters: 10, timestamp: Date.now() - 2_000 });
const DAY = 86_400_000;

let n = 0;
async function person(ageDays = 10) {
  const u = await createTestUser(`editor${n++}_v`, {
    emailVerifiedAt: new Date(),
    createdAt: new Date(Date.now() - ageDays * DAY),
  });
  return { id: u.id, token: (await createSession(u.id, 'MOBILE')).token };
}
let placeId: string;
const edit = (token: string, body: object, at = SPOT) =>
  call(editPOST as H, 'POST', { token, id: placeId, body: { reading: reading(at), ...body } });

beforeEach(async () => {
  await resetDb();
  await relaxBurstLimits();
  await db.appConfiguration.createMany({
    data: [{ key: 'rateLimit.placeEdit.perDay', value: 100 }],
  });
  invalidateConfigCache();
  await importServiceArea(db, readBoundaryFile());
  await importOsmPlaces(db, [CAFE]);
  placeId = (await db.businessPlace.findFirstOrThrow()).id;
});

describe('suggesting a place edit (D276)', () => {
  it('saves only what changed, with the pin taken from the reading, and nothing goes live yet', async () => {
    const p = await person();
    const r = await edit(p.token, {
      name: 'New Cafe',
      category: 'cafe', // same as now: dropped
      movePin: true,
      note: 'It was renamed',
    });
    expect(r.status).toBe(201);
    const row = await db.placeEditSuggestion.findFirstOrThrow();
    expect(row).toMatchObject({
      name: 'New Cafe',
      category: null,
      address: null,
      latitude: SPOT.latitude,
      longitude: SPOT.longitude,
      status: 'PENDING',
    });
    expect((await db.businessPlace.findUniqueOrThrow({ where: { id: placeId } })).name).toBe(
      'Old Cafe',
    );
    expect((await reviewQueue()).counts.placeEdit).toBe(1);
  });

  // 🔒 Only nearby, confirmed accounts a few days old, one open per person.
  it('refuses someone far away, a new account, a no-op and a second open edit', async () => {
    const p = await person();
    expect((await edit(p.token, { name: 'New Cafe' }, FAR)).status).toBe(403);
    expect((await edit((await person(0)).token, { name: 'New Cafe' })).body.error.code).toBe(
      'ACCOUNT_TOO_NEW',
    );
    expect((await edit(p.token, { name: 'Old Cafe' })).status).toBe(400);
    expect((await edit(p.token, { name: 'New Cafe' })).status).toBe(201);
    expect((await edit(p.token, { address: '1 Main Street' })).body.error.code).toBe(
      'ALREADY_SUGGESTED',
    );
    expect(await db.placeEditSuggestion.count()).toBe(1);
  });

  it('rejects unknown fields (no coordinates from the app) and an empty edit', async () => {
    const p = await person();
    expect((await edit(p.token, { latitude: 30.3, longitude: -81.6, name: 'X Cafe' })).status).toBe(
      400,
    );
    expect((await edit(p.token, {})).status).toBe(400);
  });

  it('an admin approves it (the place changes for everyone) or turns it down', async () => {
    const [a, b] = [await person(), await person()];
    await edit(a.token, { name: 'New Cafe', category: 'bar', address: '1 Main Street' });
    await edit(b.token, { name: 'Other Name' });
    const [first, second] = await db.placeEditSuggestion.findMany({ orderBy: { createdAt: 'asc' } });
    const admin = await adminHeaders((await createTestUser('mod_v', { role: 'ADMIN' })).id);
    const decide = (id: string, body: object) =>
      call(decidePOST as H, 'POST', { headers: admin, id, body });

    expect((await decide(second!.id, { decision: 'reject' })).status).toBe(400); // needs a note
    expect((await decide(second!.id, { decision: 'reject', note: 'Not right' })).status).toBe(200);
    expect((await decide(first!.id, { decision: 'approve' })).status).toBe(200);
    expect((await decide(first!.id, { decision: 'approve' })).status).toBe(409); // once only

    const place = await db.businessPlace.findUniqueOrThrow({ where: { id: placeId } });
    expect(place).toMatchObject({ name: 'New Cafe', category: 'bar', address: '1 Main Street' });
    expect(place.detailsSetAt).not.toBeNull();
    expect((await db.placeEditSuggestion.findUniqueOrThrow({ where: { id: second!.id } })).status).toBe(
      'REJECTED',
    );
  });

  // 🔒 Decisions are for admins only.
  it('a regular person can’t approve their own edit', async () => {
    const p = await person();
    await edit(p.token, { name: 'New Cafe' });
    const row = await db.placeEditSuggestion.findFirstOrThrow();
    const r = await call(decidePOST as H, 'POST', {
      token: p.token,
      id: row.id,
      body: { decision: 'approve' },
    });
    expect([401, 403]).toContain(r.status);
    expect((await db.placeEditSuggestion.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'PENDING',
    );
  });
});
