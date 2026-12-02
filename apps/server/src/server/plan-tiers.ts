import type { PlanCode, PlanEntitlements } from '@jax/shared';
import { Prisma, type PrismaClient } from '../generated/prisma/client';

/**
 * D202: the starter tiers. Created by the seed when missing (a plan with the same name is
 * adopted and given its code); never overwritten, so the admin's later changes stay. What
 * each tier gives is the owner's list (D204; D248 for launch). Prices stay empty until decided
 * (Q28). Free is forever; new accounts start with a 30-day Standard trial (D248).
 */
export const STARTER_TIERS: {
  code: PlanCode;
  name: string;
  rank: number;
  durationDays: number | null;
  entitlements: Required<PlanEntitlements>;
}[] = [
  // D278 (Kenny, 2026-12-01): the launch tiers (replaces D204 / D248's numbers).
  {
    code: 'FREE',
    name: 'Free',
    rank: 1,
    durationDays: null,
    entitlements: {
      'ads.live': 1,
      'ads.goLivesPerMonth': 3,
      'ads.library': 20,
      'ads.reach': 'NEAR', // about a mile around the place (or the event)
      'ads.maxZips': 1,
      'ads.maxDays': 7,
      'ads.links': false,
      insights: false,
      'insights.reach': 'OWN_ZIP',
      'insights.nearbyZips': 0,
      'events.limit': null, // unused since D278 (events.stored)
      'events.stored': 5,
      'boosts.perMonth': 0,
      'boosts.monthlyStandard': 0, // D279
      'boosts.monthlyPremium': 0,
      'storage.maxMB': 250, // D263 (hub)
    },
  },
  {
    code: 'STANDARD',
    name: 'Standard',
    rank: 2,
    durationDays: null,
    entitlements: {
      'ads.live': 4,
      'ads.goLivesPerMonth': 15,
      'ads.library': 20,
      'ads.reach': 'ZIPS', // the business picks up to 2 ZIPs (its own isn't automatic)
      'ads.maxZips': 2,
      'ads.maxDays': null,
      'ads.links': true,
      insights: true,
      'insights.reach': 'NEARBY',
      'insights.nearbyZips': 4,
      'events.limit': null,
      'events.stored': 10,
      'boosts.perMonth': 0,
      'boosts.monthlyStandard': 1, // D279
      'boosts.monthlyPremium': 0,
      'storage.maxMB': 1024,
    },
  },
  {
    code: 'PREMIUM',
    name: 'Premium',
    rank: 3,
    durationDays: null,
    entitlements: {
      'ads.live': 8,
      'ads.goLivesPerMonth': 25,
      'ads.library': 20,
      'ads.reach': 'CITY',
      'ads.maxZips': 30,
      'ads.maxDays': null,
      'ads.links': true,
      insights: true,
      'insights.reach': 'ALL',
      'insights.nearbyZips': 0,
      'events.limit': null,
      'events.stored': 10,
      'boosts.perMonth': 0,
      'boosts.monthlyStandard': 0, // D279
      'boosts.monthlyPremium': 1,
      'storage.maxMB': 2048,
    },
  },
  {
    // D278: event organizers' fixed settings (no subscription to choose, no trial).
    code: 'ORGANIZER',
    name: 'Event organizer',
    rank: 0,
    durationDays: null,
    entitlements: {
      'ads.live': 1,
      'ads.goLivesPerMonth': 1,
      'ads.library': 20,
      'ads.reach': 'ZIPS', // one free event ad, 1 ZIP; boosts reach further
      'ads.maxZips': 1,
      'ads.maxDays': null,
      'ads.links': false,
      insights: false,
      'insights.reach': 'OWN_ZIP',
      'insights.nearbyZips': 0,
      'events.limit': null,
      'events.stored': 10,
      'boosts.perMonth': 0,
      'boosts.monthlyStandard': 0, // D279
      'boosts.monthlyPremium': 0,
      'storage.maxMB': 250,
    },
  },
];

export async function ensureTiers(client: PrismaClient) {
  for (const t of STARTER_TIERS) {
    const existing =
      (await client.plan.findUnique({ where: { code: t.code } })) ??
      (await client.plan.findUnique({ where: { name: t.name } }));
    if (existing) {
      if (!existing.code) {
        await client.plan.update({
          where: { id: existing.id },
          data: { code: t.code, rank: t.rank, durationDays: t.durationDays },
        });
      }
      continue;
    }
    await client.plan.create({
      data: {
        code: t.code,
        name: t.name,
        rank: t.rank,
        durationDays: t.durationDays,
        // The old columns stay in step until the website reads entitlements (D202).
        liveAdLimit: t.entitlements['ads.live'],
        includesInsights: t.entitlements.insights,
        prices: { create: { amountCents: null, interval: 'MONTH' } },
        entitlements: {
          // A JSON null (e.g. no day limit) needs Prisma's marker, not a plain null.
          create: Object.entries(t.entitlements).map(([key, value]) => ({
            key,
            value: value === null ? Prisma.JsonNull : value,
          })),
        },
      },
    });
  }
}
