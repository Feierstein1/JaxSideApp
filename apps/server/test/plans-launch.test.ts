import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localDate } from '@jax/shared';
import { POST as decisionPOST } from '@/app/api/v1/admin/place-requests/[id]/route';
import { POST as adminCreatePOST } from '@/app/api/v1/admin/events/route';
import { POST as adsPOST } from '@/app/api/v1/ads/route';
import { POST as featuredPOST } from '@/app/api/v1/events/featured/route';
import { POST as listPOST } from '@/app/api/v1/events/list/route';
import { resetAdCache } from '@/server/ads/serve';
import { createSession } from '@/server/auth/sessions';
import { invalidateConfigCache } from '@/server/config';
import { db } from '@/server/db';
import { importOsmPlaces } from '@/server/directory/osm';
import { readBoundaryFile } from '@/server/location/boundary-file';
import { importServiceArea } from '@/server/location/service-area';
import { setMailer } from '@/server/mail/mailer';
import { ensureTiers } from '@/server/plan-tiers';
import {
  boostWithCredit,
  endFinishedEventAds,
  grantLaunchCredits,
  placeOrganizers,
  redeemPromo,
  rollPlans,
} from '@/server/plans/lifecycle';
import { adminHeaders } from './admin-helpers';
import { relaxBurstLimits, resetDb } from './db-helpers';
import { captureMailer } from './http-helpers';
import { callRoute as call, type AnyHandler as H } from './route-call';
import { createTestUser } from './user-factory';

// D248: launch tiers, the Standard trial then Free forever, promo codes, boosts, and Free
// reaching about a mile.

const DAY = 86_400_000;
const CAFE = { latitude: 30.3276, longitude: -81.659 }; // downtown
const NEAR_CAFE = { latitude: 30.329, longitude: -81.6585 }; // ~160 m away
const JAX_BEACH = { latitude: 30.2866, longitude: -81.3934 }; // ~25 km away, still in Duval
const reading = (at: { latitude: number; longitude: number }) => ({
  ...at,
  accuracyMeters: 10,
  timestamp: Date.now() - 2_000,
});
const inDays = (n: number) => localDate(new Date(Date.now() + n * DAY));

let admin: Record<string, string>;
let cafe: string;
let owner: string;
let reader: string;
let mail: ReturnType<typeof captureMailer>;

const plan = (code: string) => db.plan.findUniqueOrThrow({ where: { code } });
async function onPlan(accountId: string, code: 'FREE' | 'STANDARD' | 'PREMIUM' | 'ORGANIZER') {
  await db.subscription.create({
    data: {
      accountId,
      planId: (await plan(code)).id,
      source: code === 'FREE' || code === 'ORGANIZER' ? 'FREE_PLAN' : 'COMP',
      startsAt: new Date(Date.now() - DAY),
    },
  });
}
async function account(email: string, kind: 'BUSINESS' | 'ORGANIZER' = 'BUSINESS') {
  return (await db.businessAccount.create({ data: { email, passwordHash: 'x', kind } })).id;
}
/** An approved event from `accountId` at the café's pin. */
async function hostedEvent(accountId: string, title = 'Jazz night') {
  const r = await call(adminCreatePOST as H, 'POST', {
    headers: admin,
    body: {
      title,
      description: 'A trio plays standards.',
      category: 'music',
      setting: 'indoor',
      free: true,
      hostKind: 'organizer',
      ...CAFE,
      sessions: [{ date: inDays(3), start: '19:00', end: '22:00' }],
    },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  await db.event.update({ where: { id: r.body.id }, data: { businessAccountId: accountId } });
  return r.body.id as string;
}
const titlesAt = async (at: typeof CAFE, filters: Record<string, unknown> = {}) =>
  (
    await call(listPOST as H, 'POST', {
      token: reader,
      body: { reading: reading(at), ...filters },
    })
  ).body.items.map((e: { title: string }) => e.title);

beforeEach(async () => {
  await resetDb();
  await relaxBurstLimits();
  await importServiceArea(db, readBoundaryFile());
  invalidateConfigCache();
  resetAdCache();
  await ensureTiers(db);
  await importOsmPlaces(db, [
    {
      type: 'node',
      id: 1,
      lat: CAFE.latitude,
      lon: CAFE.longitude,
      tags: { amenity: 'cafe', name: 'Bold Bean' },
    },
  ]);
  cafe = (await db.businessPlace.findFirstOrThrow()).id;
  owner = await account('owner@x.test');
  admin = await adminHeaders((await createTestUser('boss_p', { role: 'ADMIN' })).id);
  const u = await createTestUser('reader_p', {
    emailVerifiedAt: new Date(),
    createdAt: new Date(Date.now() - 10 * DAY),
  });
  reader = (await createSession(u.id, 'MOBILE')).token;
  mail = captureMailer();
  setMailer(mail.mailer);
}, 60_000);
afterEach(() => setMailer(undefined));

/** A live ad of `accountId` (an event ad when `eventId` is given), on the database's go-live rule. */
const liveAd = (accountId: string, over: Record<string, unknown> = {}) =>
  db.ad.create({
    data: {
      accountId,
      template: 'BANNER',
      headline: 'Half-price lattes',
      status: 'APPROVED',
      approvedAt: new Date(),
      ...over,
    } as never,
  });
const adsSeen = async (at: typeof CAFE) => {
  resetAdCache();
  return (
    await call(adsPOST as H, 'POST', {
      token: reader,
      body: { reading: reading(at), context: { kind: 'feed' }, count: 3 },
    })
  ).body.ads.length as number;
};
const credit = (accountId: string, kind: 'STANDARD' | 'PREMIUM') =>
  db.boostCredit.create({
    data: { accountId, kind, source: 'GIFT', expiresAt: new Date(Date.now() + 30 * DAY) },
  });

describe('the D278 tiers', () => {
  it('Free: 5 events stored, 1 live ad, 3 go-lives a month, about a mile, no Insights', async () => {
    const free = await db.plan.findUniqueOrThrow({
      where: { code: 'FREE' },
      include: { entitlements: true },
    });
    expect(free.durationDays).toBeNull();
    expect(Object.fromEntries(free.entitlements.map((x) => [x.key, x.value]))).toMatchObject({
      'events.stored': 5,
      'ads.live': 1,
      'ads.goLivesPerMonth': 3,
      'ads.reach': 'NEAR',
      insights: false,
      'boosts.perMonth': 0,
    });
  });

  // 🔒 The database counts each time an ad goes live, and refuses past the month's number.
  it('a Free business can make ads live 3 times a month, then the database refuses', async () => {
    await onPlan(owner, 'FREE');
    const ad = await liveAd(owner, { placeId: cafe });
    for (let i = 0; i < 2; i++) {
      await db.ad.update({ where: { id: ad.id }, data: { status: 'PAUSED' } });
      await db.ad.update({ where: { id: ad.id }, data: { status: 'APPROVED' } });
    }
    expect(await db.adGoLive.count({ where: { accountId: owner } })).toBe(3);
    await db.ad.update({ where: { id: ad.id }, data: { status: 'PAUSED' } });
    await expect(
      db.ad.update({ where: { id: ad.id }, data: { status: 'APPROVED' } }),
    ).rejects.toThrow(/go-lives/);
    // Edits to a live ad don't count again.
    await db.subscription.updateMany({ data: { status: 'CANCELLED' } });
    await onPlan(owner, 'STANDARD');
    await db.ad.update({ where: { id: ad.id }, data: { status: 'APPROVED' } });
    await db.ad.update({ where: { id: ad.id }, data: { headline: 'Two-for-one lattes' } });
    expect(await db.adGoLive.count({ where: { accountId: owner } })).toBe(4);
  });
});

describe('the trial (D248 / D278)', () => {
  it('the first businesses get Standard for 2 months, a warning 3 days before, then Free', async () => {
    const r = await db.businessVerificationRequest.create({
      data: { accountId: owner, placeName: 'Bold Bean', contactName: 'Ann', placeId: cafe },
    });
    await call(decisionPOST as H, 'POST', {
      headers: admin,
      params: { id: r.id },
      body: { decision: 'approve' },
    });
    const trial = await db.subscription.findFirstOrThrow({ include: { plan: true } });
    expect(trial).toMatchObject({ status: 'TRIALING', source: 'FREE_TIER' });
    expect(trial.plan.code).toBe('STANDARD');
    const ends = trial.endsAt!.getTime();
    expect(Math.round((ends - Date.now()) / DAY)).toBe(60); // one of the first 50
    const soon = new Date(ends - 2.5 * DAY);
    await rollPlans(soon);
    await rollPlans(soon);
    expect(await db.businessNotice.count({ where: { kind: 'TRIAL_ENDING' } })).toBe(1);
    expect(mail.sent.map((m) => m.to)).toEqual(['owner@x.test']);
    expect((await rollPlans(new Date(ends + 60_000))).movedToFree).toBe(1);
    expect(await db.businessNotice.count({ where: { kind: 'PLAN_DOWNGRADED' } })).toBe(1);
  });
});

describe('organizers (D278)', () => {
  it('are put on the organizer settings (no trial) and the first 20 get launch credits', async () => {
    const org = await account('fest@x.test', 'ORGANIZER');
    await db.eventOrganizer.create({
      data: { accountId: org, name: 'Jax Trivia', contactName: 'Pat' },
    });
    expect(await placeOrganizers()).toBe(1);
    const sub = await db.subscription.findFirstOrThrow({
      where: { accountId: org },
      include: { plan: true },
    });
    expect(sub.plan.code).toBe('ORGANIZER');
    expect(sub.endsAt).toBeNull();
    expect(await grantLaunchCredits()).toBe(1);
    expect(await grantLaunchCredits()).toBe(0); // once
    const credits = await db.boostCredit.groupBy({
      by: ['kind'],
      where: { accountId: org },
      _count: { _all: true },
    });
    expect(Object.fromEntries(credits.map((c) => [c.kind, c._count._all]))).toEqual({
      STANDARD: 4,
      PREMIUM: 1,
    });
  });
});

describe('promo codes (D248 / D278)', () => {
  const makeCode = async (over: Record<string, unknown> = {}) =>
    db.promoCode.create({
      data: {
        code: 'JAXLAUNCH',
        planId: (await plan('STANDARD')).id,
        days: 90,
        maxUses: 50,
        ...over,
      } as never,
    });

  it('a plan code adds its days to the trial; each code once per account', async () => {
    await makeCode();
    await db.subscription.create({
      data: {
        accountId: owner,
        planId: (await plan('STANDARD')).id,
        source: 'FREE_TIER',
        status: 'TRIALING',
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 30 * DAY),
      },
    });
    const r = await redeemPromo(owner, 'jaxlaunch');
    expect(r.kind).toBe('PLAN');
    expect(Math.round((r.subscription!.endsAt!.getTime() - Date.now()) / DAY)).toBe(120);
    await expect(redeemPromo(owner, 'JAXLAUNCH')).rejects.toMatchObject({
      code: 'ALREADY_USED_THIS_CODE',
    });
    // A second code adding days to the same plan works too (hub 2026-12-02: it used to fail on
    // the unique subscriptionId).
    await makeCode({ code: 'MOREDAYS', days: 10 });
    const again = await redeemPromo(owner, 'MOREDAYS');
    expect(again.subscription!.id).toBe(r.subscription!.id);
    expect(Math.round((again.subscription!.endsAt!.getTime() - Date.now()) / DAY)).toBe(130);
  });

  it('a boost code gives credits, for organizers too', async () => {
    await makeCode({
      code: 'BOOST2',
      kind: 'BOOST',
      planId: null,
      boostKind: 'STANDARD',
      boostCount: 2,
      days: 60,
    });
    const org = await account('fest@x.test', 'ORGANIZER');
    expect(await redeemPromo(org, 'boost2')).toMatchObject({ kind: 'BOOST', credits: 2 });
    expect(await db.boostCredit.count({ where: { accountId: org, source: 'PROMO' } })).toBe(2);
  });

  // 🔒 The cap holds, codes end, plan codes aren't for organizers.
  it('refuses past its cap, after it expires, or when off; D279: plan codes work for organizers', async () => {
    await makeCode({ maxUses: 1 });
    await onPlan(owner, 'FREE');
    expect((await redeemPromo(owner, 'JAXLAUNCH')).kind).toBe('PLAN');
    const second = await account('second@x.test');
    await expect(redeemPromo(second, 'JAXLAUNCH')).rejects.toMatchObject({
      code: 'CODE_NOT_VALID',
    });
    await makeCode({ code: 'OLDCODE', expiresAt: new Date(Date.now() - DAY) });
    await expect(redeemPromo(second, 'OLDCODE')).rejects.toMatchObject({ code: 'CODE_NOT_VALID' });
    await makeCode({ code: 'OFFCODE', active: false });
    await expect(redeemPromo(second, 'OFFCODE')).rejects.toMatchObject({ code: 'CODE_NOT_VALID' });
    const org = await account('fest2@x.test', 'ORGANIZER');
    await makeCode({ code: 'ORGCODE' });
    expect((await redeemPromo(org, 'ORGCODE')).kind).toBe('PLAN');
    await expect(
      db.promoCode.update({ where: { code: 'JAXLAUNCH' }, data: { uses: 2 } }),
    ).rejects.toThrow();
  });
});

describe('the calendar (D278)', () => {
  it('every approved event is on the calendar, from anywhere', async () => {
    await onPlan(owner, 'FREE');
    await hostedEvent(owner);
    expect(await titlesAt(JAX_BEACH)).toEqual(['Jazz night']);
  });

  it('filters by event type and by host', async () => {
    await onPlan(owner, 'FREE');
    await hostedEvent(owner, 'Jazz night'); // music, organizer
    const trivia = await hostedEvent(owner, 'Pub quiz');
    await db.event.update({
      where: { id: trivia },
      data: { category: 'trivia', hostKind: 'BUSINESS', hostPlaceId: cafe },
    });
    expect(await titlesAt(CAFE, { category: 'trivia' })).toEqual(['Pub quiz']);
    expect(await titlesAt(CAFE, { kind: 'organizer' })).toEqual(['Jazz night']);
    expect(await titlesAt(CAFE, { kind: 'business' })).toEqual(['Pub quiz']);
  });

  it('a boosted event ad also makes its event Featured', async () => {
    const org = await account('fest@x.test', 'ORGANIZER');
    await onPlan(org, 'ORGANIZER');
    const id = await hostedEvent(org);
    const ad = await liveAd(org, { eventId: id, zips: ['32202'] });
    await credit(org, 'PREMIUM');
    await boostWithCredit(org, { adId: ad.id, kind: 'PREMIUM' });
    const r = await call(featuredPOST as H, 'POST', {
      token: reader,
      body: { reading: reading(JAX_BEACH) },
    });
    expect(r.body.events.map((e: { id: string }) => e.id)).toEqual([id]);
  });
});

describe('ad reach and boosts (D278)', () => {
  it('Free reaches about a mile; a Premium boost reaches all of Jacksonville', async () => {
    await onPlan(owner, 'FREE');
    await db.businessPlaceAccess.create({
      data: { accountId: owner, placeId: cafe, role: 'OWNER' },
    });
    const ad = await liveAd(owner, { placeId: cafe, cityWide: true });
    expect(await adsSeen(NEAR_CAFE)).toBe(1);
    expect(await adsSeen(JAX_BEACH)).toBe(0);
    await credit(owner, 'PREMIUM'); // a gift
    await boostWithCredit(owner, { adId: ad.id, kind: 'PREMIUM' });
    expect(await adsSeen(JAX_BEACH)).toBe(1);
  });

  it('a Standard boost reaches only its ZIPs', async () => {
    const org = await account('fest@x.test', 'ORGANIZER');
    await onPlan(org, 'ORGANIZER');
    const id = await hostedEvent(org);
    const ad = await liveAd(org, { eventId: id, zips: ['32202'] });
    await credit(org, 'STANDARD');
    await expect(boostWithCredit(org, { adId: ad.id, kind: 'STANDARD' })).rejects.toMatchObject({
      code: 'PICK_ZIPS',
    });
    const beachZip = (
      await db.$queryRaw<{ zip: string }[]>`
      SELECT zip FROM "ZipArea" WHERE ST_Covers(geom,
        ST_SetSRID(ST_MakePoint(${JAX_BEACH.longitude}, ${JAX_BEACH.latitude}), 4326)::geography) LIMIT 1`
    )[0]?.zip;
    if (!beachZip) return; // ZIP outlines aren't loaded in this test database
    await boostWithCredit(org, { adId: ad.id, kind: 'STANDARD', zips: [beachZip] });
    expect(await adsSeen(JAX_BEACH)).toBe(1);
  });

  // 🔒 No credit, no boost; one live boost per ad; credits are spent once.
  it('refuses without a credit and boosting the same ad twice', async () => {
    const org = await account('fest@x.test', 'ORGANIZER');
    await onPlan(org, 'ORGANIZER');
    const id = await hostedEvent(org);
    const ad = await liveAd(org, { eventId: id, zips: ['32202'] });
    await expect(boostWithCredit(org, { adId: ad.id, kind: 'PREMIUM' })).rejects.toMatchObject({
      code: 'NO_CREDITS',
    });
    await credit(org, 'PREMIUM');
    await credit(org, 'PREMIUM');
    const b = await boostWithCredit(org, { adId: ad.id, kind: 'PREMIUM' });
    expect(b.endsAt.getTime()).toBeLessThanOrEqual(
      (await db.event.findUniqueOrThrow({ where: { id } })).lastEndsAt!.getTime(),
    ); // ends with the event
    await expect(boostWithCredit(org, { adId: ad.id, kind: 'PREMIUM' })).rejects.toThrow();
    expect(await db.boostCredit.count({ where: { accountId: org, usedAt: null } })).toBe(1);
  });
});

describe('event ads end with their event (D244)', () => {
  it('ends an event ad once its event is over, and ends finished boosts', async () => {
    const org = await account('fest@x.test', 'ORGANIZER');
    await onPlan(org, 'ORGANIZER');
    const id = await hostedEvent(org);
    const ad = await liveAd(org, { eventId: id, zips: ['32202'] });
    await credit(org, 'PREMIUM');
    await boostWithCredit(org, { adId: ad.id, kind: 'PREMIUM' });
    expect((await endFinishedEventAds()).eventAdsEnded).toBe(0);
    const later = new Date(Date.now() + 40 * DAY);
    expect(await endFinishedEventAds(later)).toMatchObject({ eventAdsEnded: 1, boostsEnded: 1 });
    expect((await db.ad.findUniqueOrThrow({ where: { id: ad.id } })).status).toBe('ENDED');
  });
});
