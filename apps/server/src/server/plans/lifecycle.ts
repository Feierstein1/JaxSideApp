import {
  addMonths,
  APP_TIME_ZONE,
  localDate,
  localToUtc,
  nearestNeighborhood,
  NO_PLAN_ENTITLEMENTS,
  planEntitlements,
  TRIAL_DAYS,
  TRIAL_NOTICE_DAYS,
  type BoostStartInput,
} from '@jax/shared';
import type { Prisma } from '@/generated/prisma/client';
import { db } from '../db';
import { ApiError } from '../http';
import { sendSafely } from '../mail/mailer';
import { planEndingEmail } from '../mail/templates';

/*
 * D248: a business's plan over time. Every new account gets Standard free for 30 days once
 * (the trial: one per account and per place), then Free forever. A promo code gives a plan for
 * some days. When a trial, promo or comp ends, the account moves to Free (a subscription with
 * no end). Three days before, the business gets a notice and an email; on the switch, a
 * "You're now on Free" notice the website shows once. Boosts come from the plan's monthly
 * allowance. The owner website writes the same rows for organizers and codes (shared rules).
 */

const DAY_MS = 86_400_000;
export const CURRENT = ['TRIALING', 'ACTIVE', 'PAST_DUE'] as const;

const currentWhere = (now: Date) => ({
  status: { in: [...CURRENT] },
  startsAt: { lte: now },
  OR: [{ endsAt: null }, { endsAt: { gt: now } }],
});

/** D278: how many businesses get the longer launch trial, and how long it is. */
export const LAUNCH_TRIALS = 50;
export const LAUNCH_TRIAL_DAYS = 60;
/** D278: the first organizers' boost credits (4 Standard + 1 Premium), lasting 6 months. */
export const LAUNCH_CREDIT_ORGANIZERS = 20;
export const LAUNCH_CREDITS = { STANDARD: 4, PREMIUM: 1 } as const;
export const CREDIT_MONTHS = 6;

/**
 * D278: an organizer with no current plan goes on ORGANIZER (no end, no trial). D279: an
 * organizer on Standard or Premium keeps it (this does nothing then). Never fails.
 */
export async function placeOnOrganizerPlan(
  tx: Prisma.TransactionClient,
  accountId: string,
  now: Date,
) {
  const organizer = await tx.plan.findFirst({ where: { code: 'ORGANIZER' }, select: { id: true } });
  if (!organizer) return;
  const current = await tx.subscription.findFirst({
    where: { accountId, status: { in: [...CURRENT] } },
  });
  if (current) return;
  await tx.subscription.create({
    data: { accountId, planId: organizer.id, source: 'FREE_PLAN', startsAt: now },
  });
}

/**
 * The account's trial: Standard for `TRIAL_DAYS`, if neither the account nor the place has had
 * one and it has no current plan (never fails; an organizer has no place).
 */
export async function startTrial(
  tx: Prisma.TransactionClient,
  accountId: string,
  placeId: string | null,
  now: Date,
) {
  const standard = await tx.plan.findFirst({
    where: { code: 'STANDARD', active: true },
    select: { id: true },
  });
  if (!standard) return;
  // D278: the first 50 businesses get 2 months of Standard; everyone after that 30 days.
  const given = await tx.subscription.count({ where: { source: 'FREE_TIER' } });
  const days = given < LAUNCH_TRIALS ? LAUNCH_TRIAL_DAYS : TRIAL_DAYS;
  const endsAt = new Date(now.getTime() + days * DAY_MS);
  // ON CONFLICT: the account or place already had its trial, or the account has a plan.
  await tx.$executeRaw`
    INSERT INTO "Subscription"
      (id, "accountId", "planId", status, source, "startsAt", "endsAt", "freeTierPlaceId",
       "currentPeriodStart", "currentPeriodEnd", "createdAt")
    VALUES (gen_random_uuid(), ${accountId}::uuid, ${standard.id}::uuid, 'TRIALING', 'FREE_TIER',
       ${now}, ${endsAt}, ${placeId}::uuid, ${now}, ${endsAt}, ${now})
    ON CONFLICT DO NOTHING`;
}

/** A line about Free for notices and emails ("5 new events a month, 1 live ad, …"). */
async function freeSummary() {
  const free = await db.plan.findFirst({
    where: { code: 'FREE' },
    include: { entitlements: true },
  });
  const e = { ...NO_PLAN_ENTITLEMENTS, ...planEntitlements(free?.entitlements ?? []) };
  const events = `${e['events.stored']} events at a time`;
  const ads = `${e['ads.live']} live ad${e['ads.live'] === 1 ? '' : 's'}`;
  return `${events}, ${ads}, shown to people within about a mile`;
}

const dateText = (d: Date) =>
  d.toLocaleDateString('en-US', { timeZone: APP_TIME_ZONE, month: 'long', day: 'numeric' });

/**
 * Daily (maintenance): plans that ended are marked expired and the account moves to Free;
 * plans ending within `TRIAL_NOTICE_DAYS` (trials, promos, comps) get their notice and email
 * once. Returns counts for the report.
 */
export async function rollPlans(now = new Date()) {
  const free = await db.plan.findFirst({
    where: { code: 'FREE' },
    select: { id: true, rank: true },
  });
  // 1. Ending soon: tell them once (paid plans renew, so only free ones).
  const soon = await db.subscription.findMany({
    where: {
      status: { in: [...CURRENT] },
      source: { in: ['FREE_TIER', 'PROMO', 'COMP'] },
      endingNoticeAt: null,
      endsAt: { gt: now, lte: new Date(now.getTime() + TRIAL_NOTICE_DAYS * DAY_MS) },
      plan: { code: { not: 'FREE' } },
    },
    include: { plan: { select: { name: true } }, account: { select: { email: true } } },
  });
  const summary = soon.length ? await freeSummary() : '';
  for (const s of soon) {
    const claimed = await db.subscription.updateMany({
      where: { id: s.id, endingNoticeAt: null },
      data: { endingNoticeAt: now },
    });
    if (!claimed.count) continue;
    const what =
      s.source === 'FREE_TIER' ? `Your ${s.plan.name} trial` : `Your ${s.plan.name} plan`;
    const title = `${what} ends on ${dateText(s.endsAt!)}`;
    const body = `You'll move to Free: ${summary}. Your approved events stay listed.`;
    await db.businessNotice.create({
      data: {
        accountId: s.accountId,
        kind: 'TRIAL_ENDING',
        title,
        body,
        link: '/account/plan',
        createdAt: now,
      },
    });
    if (s.account.email) {
      await sendSafely(planEndingEmail(s.account.email, title, body), 'plan-ending');
    }
  }

  // 2. Ended: expired, then Free (no end) for owner accounts left without a plan.
  const ended = await db.subscription.findMany({
    where: { status: { in: [...CURRENT] }, endsAt: { lte: now } },
    include: { plan: { select: { rank: true, name: true } } },
  });
  let movedToFree = 0;
  for (const s of ended) {
    const done = await db.subscription.updateMany({
      where: { id: s.id, status: { in: [...CURRENT] } },
      data: { status: 'EXPIRED' },
    });
    if (!done.count || !free) continue;
    const moved = await db.$transaction(async (tx) => {
      if (
        await tx.subscription.count({ where: { accountId: s.accountId, ...currentWhere(now) } })
      ) {
        return false;
      }
      // D278: an organizer's gifted or older plan ends back on the organizer settings.
      const kind = (
        await tx.businessAccount.findUnique({ where: { id: s.accountId }, select: { kind: true } })
      )?.kind;
      if (kind === 'ORGANIZER') {
        await placeOnOrganizerPlan(tx, s.accountId, now);
        return false;
      }
      await tx.subscription.create({
        data: { accountId: s.accountId, planId: free.id, source: 'FREE_PLAN', startsAt: now },
      });
      if (s.plan.rank > free.rank) {
        await tx.businessNotice.create({
          data: {
            accountId: s.accountId,
            kind: 'PLAN_DOWNGRADED',
            title: 'You’re now on Free',
            body: `Your ${s.plan.name} ${s.source === 'FREE_TIER' ? 'trial' : 'plan'} ended. Free gives you ${await freeSummary()}. Upgrade any time on your Plan page.`,
            link: '/account/plan',
            createdAt: now,
          },
        });
      }
      return true;
    });
    if (moved) movedToFree++;
  }
  return { subscriptionsExpired: ended.length, movedToFree, planEndingNotices: soon.length };
}

/**
 * D248: an event ad whose event is over (no date to come) or off the calendar is ended, so the
 * website lists it as ended and it stops taking a live slot. Boosts past their days end too.
 */
export async function endFinishedEventAds(now = new Date()) {
  const ads = await db.$executeRaw`
    UPDATE "Ad" a SET status = 'ENDED', "updatedAt" = ${now}
    FROM "Event" e
    WHERE a."eventId" = e.id AND a.status IN ('APPROVED', 'PAUSED')
      AND (e.status NOT IN ('APPROVED') OR e."lastEndsAt" IS NULL OR e."lastEndsAt" <= ${now})`;
  // D247: website events go live without passing through us; give any without a
  // neighborhood one (the website should set it with the shared `nearestNeighborhood`).
  const unnamed = await db.event.findMany({
    where: {
      neighborhood: null,
      latitude: { not: null },
      status: { in: ['APPROVED', 'CANCELLED'] },
    },
    select: { id: true, latitude: true, longitude: true },
    take: 500,
  });
  for (const e of unnamed) {
    const name = nearestNeighborhood({ latitude: e.latitude!, longitude: e.longitude! });
    if (name) await db.event.update({ where: { id: e.id }, data: { neighborhood: name } });
  }
  const boosts = await db.boost.updateMany({
    where: { status: 'ACTIVE', endsAt: { lte: now } },
    data: { status: 'ENDED' },
  });
  return { eventAdsEnded: ads, boostsEnded: boosts.count, eventsNamed: unnamed.length };
}

// ───────────────────────────── Promo codes ─────────────────────────────

/**
 * D248: a business uses a promo code (the website calls the same rule). One code per account,
 * ever; the code's use count can't pass its cap (checked atomically). If the account is on the
 * same plan for free (trial or promo), the days are added to it; otherwise its current free plan
 * ends and the promo plan starts now. Never for an account on a paid plan (D279: organizers too).
 */
export async function redeemPromo(accountId: string, rawCode: string, now = new Date()) {
  const code = rawCode.trim().toUpperCase();
  return db.$transaction(async (tx) => {
    const account = await tx.businessAccount.findUnique({
      where: { id: accountId },
      select: { kind: true, createdById: true },
    });
    if (!account || account.createdById) {
      throw new ApiError(403, 'OWNER_ONLY', 'Promo codes are used by the account owner.');
    }
    const promoRow = await tx.promoCode.findUnique({
      where: { code },
      select: { id: true, kind: true },
    });
    // D279: PLAN and BOOST codes work for businesses and organizers alike (an organizer's code
    // plan replaces ORGANIZER for its days, then they're back on ORGANIZER).
    if (
      promoRow &&
      (await tx.promoRedemption.count({ where: { accountId, codeId: promoRow.id } }))
    ) {
      throw new ApiError(409, 'ALREADY_USED_THIS_CODE', 'This account already used this code.');
    }
    // Claim a use atomically (the CHECK also stops uses passing maxUses).
    const [promo] = await tx.$queryRaw<
      {
        id: string;
        kind: 'PLAN' | 'BOOST';
        planId: string | null;
        days: number;
        boostKind: 'STANDARD' | 'PREMIUM' | null;
        boostCount: number | null;
      }[]
    >`
      UPDATE "PromoCode" SET uses = uses + 1
      WHERE code = ${code} AND active AND uses < "maxUses"
        AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
      RETURNING id, kind::text AS kind, "planId", days, "boostKind"::text AS "boostKind", "boostCount"`;
    if (!promo) {
      throw new ApiError(404, 'CODE_NOT_VALID', 'That code isn’t valid, or it’s all used up.');
    }
    if (promo.kind === 'BOOST') {
      // D278: boost credits, lasting the code's `days`.
      const expiresAt = new Date(now.getTime() + promo.days * DAY_MS);
      await tx.boostCredit.createMany({
        data: Array.from({ length: promo.boostCount ?? 0 }, () => ({
          accountId,
          kind: promo.boostKind!,
          source: 'PROMO' as const,
          givenAt: now,
          expiresAt,
          promoCodeId: promo.id,
        })),
      });
      await tx.promoRedemption.create({ data: { codeId: promo.id, accountId, redeemedAt: now } });
      return { kind: 'BOOST' as const, credits: promo.boostCount ?? 0, boostKind: promo.boostKind };
    }
    const current = await tx.subscription.findFirst({
      where: { accountId, ...currentWhere(now) },
    });
    if (current?.source === 'STRIPE') {
      throw new ApiError(409, 'ON_PAID_PLAN', 'Codes can’t be used while on a paid plan.');
    }
    let subscriptionId: string;
    if (current && current.planId === promo.planId && current.endsAt) {
      // Same plan (e.g. the Standard trial): add the days to it.
      const endsAt = new Date(current.endsAt.getTime() + promo.days * DAY_MS);
      await tx.subscription.update({
        where: { id: current.id },
        data: { endsAt, currentPeriodEnd: endsAt, endingNoticeAt: null },
      });
      subscriptionId = current.id;
    } else {
      if (current) {
        await tx.subscription.update({
          where: { id: current.id },
          data: { status: 'CANCELLED', cancelledAt: now, cancelReason: `Promo code ${code}` },
        });
      }
      const endsAt = new Date(now.getTime() + promo.days * DAY_MS);
      const sub = await tx.subscription.create({
        data: {
          accountId,
          planId: promo.planId!,
          source: 'PROMO',
          startsAt: now,
          endsAt,
          currentPeriodStart: now,
          currentPeriodEnd: endsAt,
          note: `Promo code ${code}`,
        },
      });
      subscriptionId = sub.id;
    }
    // `subscriptionId` is unique: a second code that only added days to the same plan links
    // nothing (the first redemption already points at it). Same rule as the website.
    const linked = await tx.promoRedemption.count({ where: { subscriptionId } });
    await tx.promoRedemption.create({
      data: {
        codeId: promo.id,
        accountId,
        subscriptionId: linked ? null : subscriptionId,
        redeemedAt: now,
      },
    });
    const sub = await tx.subscription.findUniqueOrThrow({
      where: { id: subscriptionId },
      include: { plan: { select: { code: true, name: true } } },
    });
    return { kind: 'PLAN' as const, subscription: sub };
  });
}

/**
 * D278: organizer accounts with no plan go on ORGANIZER (the website should place them at
 * registration; this daily step catches any it missed). D279: one on Standard / Premium is left.
 */
export async function placeOrganizers(now = new Date()) {
  const organizer = await db.plan.findFirst({ where: { code: 'ORGANIZER' }, select: { id: true } });
  if (!organizer) return 0;
  const missing = await db.businessAccount.findMany({
    where: {
      kind: 'ORGANIZER',
      createdById: null,
      revokedAt: null,
      subscriptions: { none: { status: { in: [...CURRENT] } } },
    },
    select: { id: true },
    take: 500,
  });
  for (const a of missing) {
    await db.$transaction((tx) => placeOnOrganizerPlan(tx, a.id, now));
  }
  return missing.length;
}

// ───────────────────────────── Boost credits (D278) ─────────────────────────────

/**
 * D278: the first 20 organizers (by when they registered) get 4 Standard and 1 Premium boost
 * credits, lasting 6 months. Run daily (and safe to run any time): an organizer gets them once.
 */
export async function grantLaunchCredits(now = new Date()) {
  const first = await db.eventOrganizer.findMany({
    orderBy: [{ createdAt: 'asc' }, { accountId: 'asc' }],
    take: LAUNCH_CREDIT_ORGANIZERS,
    select: { accountId: true, status: true },
  });
  let granted = 0;
  for (const o of first) {
    if (o.status === 'REJECTED' || o.status === 'REVOKED') continue;
    const done = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('launch-credits:' || ${o.accountId}))`;
      if (await tx.boostCredit.count({ where: { accountId: o.accountId, source: 'LAUNCH' } })) {
        return false;
      }
      const expiresAt = addMonthsTo(now, CREDIT_MONTHS);
      await tx.boostCredit.createMany({
        data: (['STANDARD', 'PREMIUM'] as const).flatMap((kind) =>
          Array.from({ length: LAUNCH_CREDITS[kind] }, () => ({
            accountId: o.accountId,
            kind,
            source: 'LAUNCH' as const,
            givenAt: now,
            expiresAt,
          })),
        ),
      });
      return true;
    });
    if (done) granted++;
  }
  return granted;
}

/**
 * D279: each Jacksonville calendar month, an account on a plan with `boosts.monthlyStandard` /
 * `boosts.monthlyPremium` gets that many credits (source PLAN), expiring at the month's end (no
 * carry-over). Any current plan counts: paid, trial, code or gift. Daily and safe to rerun: an
 * account gets each month's credits once (a plan changed mid-month tops up to the new numbers).
 */
export async function grantPlanCredits(now = new Date()) {
  const [month] = await db.$queryRaw<{ start: Date; end: Date }[]>`
    WITH m AS (SELECT date_trunc('month', ${now}::timestamptz AT TIME ZONE 'America/New_York') AS local)
    SELECT m.local AT TIME ZONE 'America/New_York' AS start,
           (m.local + interval '1 month') AT TIME ZONE 'America/New_York' AS "end" FROM m`;
  const subs = await db.subscription.findMany({
    where: {
      ...currentWhere(now),
      plan: {
        entitlements: {
          some: { key: { in: ['boosts.monthlyStandard', 'boosts.monthlyPremium'] } },
        },
      },
      account: { revokedAt: null, createdById: null },
    },
    select: { accountId: true, plan: { select: { entitlements: true } } },
  });
  let granted = 0;
  for (const s of subs) {
    const e = planEntitlements(s.plan.entitlements);
    const want = {
      STANDARD: e['boosts.monthlyStandard'] ?? 0,
      PREMIUM: e['boosts.monthlyPremium'] ?? 0,
    };
    if (!want.STANDARD && !want.PREMIUM) continue;
    granted += await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('plan-credits:' || ${s.accountId}))`;
      let n = 0;
      for (const kind of ['STANDARD', 'PREMIUM'] as const) {
        const have = await tx.boostCredit.count({
          where: { accountId: s.accountId, kind, source: 'PLAN', givenAt: { gte: month!.start } },
        });
        const add = want[kind] - have;
        if (add <= 0) continue;
        await tx.boostCredit.createMany({
          data: Array.from({ length: add }, () => ({
            accountId: s.accountId,
            kind,
            source: 'PLAN' as const,
            givenAt: now,
            expiresAt: month!.end,
          })),
        });
        n += add;
      }
      return n;
    });
  }
  return granted;
}

function addMonthsTo(d: Date, months: number) {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + months);
  return x;
}

/**
 * D278: boost one of the account's live ads (usually an event ad) with a credit (Standard: 1-2 ZIPs; Premium:
 * all of Jacksonville). It lasts a month or until the event ends, whichever is first, and also
 * boosts the event on the calendar. One live boost per ad (the database checks it too). The
 * website calls the same rule; payments (later) will create the boost with `source: 'PAID'`.
 */
export async function boostWithCredit(
  accountId: string,
  input: { adId: string; kind: 'STANDARD' | 'PREMIUM'; zips?: string[] },
  now = new Date(),
) {
  const zips = input.kind === 'STANDARD' ? [...new Set(input.zips ?? [])] : [];
  if (input.kind === 'STANDARD' && (zips.length < 1 || zips.length > 2)) {
    throw new ApiError(400, 'PICK_ZIPS', 'A Standard boost reaches 1 or 2 ZIP codes you pick.');
  }
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ad-slots:' || ${accountId}))`;
    // Any of its live ads: an event ad (its event still to come) or, D278, a business's own ad
    // boosted with a gifted or promo credit.
    const ad = await tx.ad.findFirst({
      where: { id: input.adId, accountId, status: 'APPROVED' },
      select: { id: true, eventId: true, event: { select: { lastEndsAt: true, status: true } } },
    });
    const eventOver =
      !!ad?.eventId &&
      (ad.event?.status !== 'APPROVED' || !ad.event.lastEndsAt || ad.event.lastEndsAt <= now);
    if (!ad || eventOver) {
      throw new ApiError(
        404,
        'NOT_FOUND',
        'Boost one of your live ads (an event ad’s event still to come).',
      );
    }
    const credit = await tx.boostCredit.findFirst({
      where: { accountId, kind: input.kind, usedAt: null, expiresAt: { gt: now } },
      orderBy: { expiresAt: 'asc' }, // the soonest to expire first
    });
    if (!credit) {
      throw new ApiError(
        409,
        'NO_CREDITS',
        `You have no ${input.kind === 'STANDARD' ? 'Standard' : 'Premium'} boosts left.`,
      );
    }
    // A month later, never past 31 days (Jan 31 + 1 month rolls into March in JavaScript).
    const monthLater = new Date(
      Math.min(addMonthsTo(now, 1).getTime(), now.getTime() + 31 * DAY_MS),
    );
    const eventEnd = ad.event?.lastEndsAt ?? null;
    const endsAt = eventEnd && eventEnd < monthLater ? eventEnd : monthLater;
    const days = Math.max(1, Math.min(31, Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS)));
    const boost = await tx.boost.create({
      data: {
        accountId,
        adId: ad.id,
        kind: input.kind,
        zips,
        days,
        startsAt: now,
        endsAt,
        source: 'CREDIT',
      },
    });
    await tx.boostCredit.update({
      where: { id: credit.id },
      data: { usedAt: now, boostId: boost.id },
    });
    return boost;
  });
}

// ───────────────────────────── Boosts ─────────────────────────────

/** The Jacksonville calendar month a moment falls in, as its first and next-first instants. */
export function monthBounds(now: Date) {
  const month = localDate(now).slice(0, 7);
  return {
    from: localToUtc(`${month}-01`, '00:00'),
    to: localToUtc(`${addMonths(month, 1)}-01`, '00:00'),
  };
}

/**
 * D248: a business boosts one of its approved ads or events (the website calls the same rule).
 * Uses the plan's `boosts.perMonth` (counted by start, Jacksonville month); one live boost per
 * ad or event. Serialised per account with the same lock as ad slots.
 */
export async function startBoost(accountId: string, input: BoostStartInput, now = new Date()) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ad-slots:' || ${accountId}))`;
    const sub = await tx.subscription.findFirst({
      where: { accountId, ...currentWhere(now) },
      include: { plan: { include: { entitlements: true } } },
    });
    const allowance = {
      ...NO_PLAN_ENTITLEMENTS,
      ...planEntitlements(sub?.plan.entitlements ?? []),
    }['boosts.perMonth'];
    const { from, to } = monthBounds(now);
    const used = await tx.boost.count({
      where: { accountId, source: 'PLAN', startsAt: { gte: from, lt: to } },
    });
    if (used >= allowance) {
      throw new ApiError(
        409,
        'NO_BOOSTS_LEFT',
        allowance === 0
          ? 'Your plan doesn’t include boosts.'
          : `Your plan includes ${allowance} boost${allowance === 1 ? '' : 's'} a month; you’ve used ${used === 1 && allowance === 1 ? 'it' : 'them'}.`,
      );
    }
    const target = input.adId
      ? await tx.ad.count({ where: { id: input.adId, accountId, status: 'APPROVED' } })
      : await tx.event.count({
          where: { id: input.eventId, businessAccountId: accountId, status: 'APPROVED' },
        });
    if (!target) {
      throw new ApiError(404, 'NOT_FOUND', 'Boost one of your approved ads or events.');
    }
    const live = await tx.boost.count({
      where: {
        status: 'ACTIVE',
        endsAt: { gt: now },
        ...(input.adId ? { adId: input.adId } : { eventId: input.eventId }),
      },
    });
    if (live) throw new ApiError(409, 'ALREADY_BOOSTED', 'This is already boosted.');
    const days = Number(input.days);
    return tx.boost.create({
      data: {
        accountId,
        adId: input.adId ?? null,
        eventId: input.eventId ?? null,
        days,
        startsAt: now,
        endsAt: new Date(now.getTime() + days * DAY_MS),
        source: 'PLAN',
      },
    });
  });
}
