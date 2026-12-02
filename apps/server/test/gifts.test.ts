import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as boostsPOST } from '@/app/api/v1/admin/businesses/[id]/boosts/route';
import { POST as compPOST } from '@/app/api/v1/admin/businesses/[id]/subscription/route';
import { createPromoCode } from '@/server/admin/promo-codes';
import { createSession } from '@/server/auth/sessions';
import { db } from '@/server/db';
import { setMailer } from '@/server/mail/mailer';
import { ensureTiers } from '@/server/plan-tiers';
import { redeemPromo, rollPlans } from '@/server/plans/lifecycle';
import { adminHeaders } from './admin-helpers';
import { relaxBurstLimits, resetDb } from './db-helpers';
import { captureMailer } from './http-helpers';
import { callRoute as call, type AnyHandler as H } from './route-call';
import { createTestUser } from './user-factory';

// D278 stage 2: Kenny's gifts (a plan or boosts) from the admin portal, and boost promo codes.

const DAY = 86_400_000;
let admin: Record<string, string>;
let adminId: string;
let business: string;
let organizer: string;
let mail: ReturnType<typeof captureMailer>;

const plan = (code: string) => db.plan.findUniqueOrThrow({ where: { code } });
const giveBoosts = (id: string, body: object, headers = admin) =>
  call(boostsPOST as H, 'POST', { headers, params: { id }, body });

beforeEach(async () => {
  await resetDb();
  await relaxBurstLimits();
  await ensureTiers(db);
  business = (
    await db.businessAccount.create({
      data: { email: 'owner@x.test', passwordHash: 'x', kind: 'BUSINESS' },
    })
  ).id;
  organizer = (
    await db.businessAccount.create({
      data: { email: 'fest@x.test', passwordHash: 'x', kind: 'ORGANIZER' },
    })
  ).id;
  const a = await createTestUser('boss_g', { role: 'ADMIN' });
  adminId = a.id;
  admin = await adminHeaders(a.id);
  mail = captureMailer();
  setMailer(mail.mailer);
}, 60_000);
afterEach(() => setMailer(undefined));

describe('gifts from JaxSide (D278)', () => {
  it('a plan gift puts a business on the plan, with a notice and an email', async () => {
    const premium = await plan('PREMIUM');
    const r = await call(compPOST as H, 'POST', {
      headers: admin,
      params: { id: business },
      body: { planId: premium.id, endsAt: new Date(Date.now() + 60 * DAY).toISOString() },
    });
    expect(r.status).toBe(201);
    expect(await db.businessNotice.findFirstOrThrow()).toMatchObject({ kind: 'GIFT_RECEIVED' });
    expect(mail.sent.map((m) => m.to)).toEqual(['owner@x.test']);
    expect(mail.sent[0]!.subject).toContain('Premium');
  });

  it('boosts go to anyone, organizers included, with a notice and an email', async () => {
    const r = await giveBoosts(organizer, { kind: 'PREMIUM', count: 2, days: 30, note: 'Thanks!' });
    expect(r.status).toBe(201);
    const credits = await db.boostCredit.findMany({ where: { accountId: organizer } });
    expect(credits).toHaveLength(2);
    expect(credits.every((c) => c.kind === 'PREMIUM' && c.source === 'GIFT')).toBe(true);
    expect(credits[0]!.grantedByAdminId).toBe(adminId);
    expect(await db.businessNotice.findFirstOrThrow()).toMatchObject({
      accountId: organizer,
      kind: 'GIFT_RECEIVED',
    });
    expect(mail.sent.map((m) => m.to)).toEqual(['fest@x.test']);
  });

  // 🔒 Organizers have fixed settings; gifts are for admins only.
  it('refuses a plan for an organizer, and gifts from anyone but an admin', async () => {
    const r = await call(compPOST as H, 'POST', {
      headers: admin,
      params: { id: organizer },
      body: { planId: (await plan('STANDARD')).id },
    });
    expect(r.body.error.code).toBe('ORGANIZER_NO_PLANS');
    const u = await createTestUser('not_admin_g');
    const token = (await createSession(u.id, 'MOBILE')).token;
    const asUser = await call(boostsPOST as H, 'POST', {
      token,
      params: { id: business },
      body: { kind: 'STANDARD', count: 1 },
    });
    expect([401, 403]).toContain(asUser.status);
    expect(await db.boostCredit.count()).toBe(0);
  });

  it('an organizer’s ended plan goes back to the organizer settings, not Free', async () => {
    await db.subscription.create({
      data: {
        accountId: organizer,
        planId: (await plan('STANDARD')).id,
        source: 'FREE_TIER',
        status: 'TRIALING',
        startsAt: new Date(Date.now() - 31 * DAY),
        endsAt: new Date(Date.now() - DAY),
      },
    });
    await rollPlans();
    const current = await db.subscription.findFirstOrThrow({
      where: { accountId: organizer, status: 'ACTIVE' },
      include: { plan: true },
    });
    expect(current.plan.code).toBe('ORGANIZER');
    expect(await db.businessNotice.count({ where: { kind: 'PLAN_DOWNGRADED' } })).toBe(0);
  });
});

describe('boost promo codes (D278)', () => {
  it('an admin makes a boost code; an organizer uses it for credits', async () => {
    await createPromoCode(adminId, {
      code: 'FESTBOOST',
      kind: 'BOOST',
      boostKind: 'STANDARD',
      boostCount: 3,
      days: 90,
      maxUses: 10,
    });
    expect(await redeemPromo(organizer, 'festboost')).toMatchObject({ kind: 'BOOST', credits: 3 });
    // 🔒 A plan code must name Standard or Premium; a boost code needs its kind and count.
    await expect(
      createPromoCode(adminId, { code: 'BADPLAN', kind: 'PLAN', days: 30, maxUses: 1 }),
    ).rejects.toThrow();
    await expect(
      createPromoCode(adminId, { code: 'BADBOOST', kind: 'BOOST', days: 30, maxUses: 1 }),
    ).rejects.toThrow();
  });
});
