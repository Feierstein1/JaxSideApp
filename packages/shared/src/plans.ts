import { z } from 'zod';

/**
 * D202: business tiers. A tier (`Plan`) gives a list of entitlements (`PlanEntitlement`
 * rows: a key and a JSON value). This is the one list of keys and their value types, used
 * by the app server, the admin portal and the owner website (which copies this file).
 * Add a key here before using it; unknown or malformed rows are ignored when read.
 */

/** Fixed tier codes the code relies on (display names can change). */
/**
 * D278: ORGANIZER holds event organizers' free settings (no price, no end, no trial). D279:
 * organizers may also be on STANDARD or PREMIUM (the same plans as businesses).
 */
export const PLAN_CODES = ['FREE', 'STANDARD', 'PREMIUM', 'ORGANIZER'] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

/**
 * D248: the trial every new account gets once (one per account and per place): Standard for
 * this many days, then Free forever. (D202 called it the free month.)
 */
export const FREE_TIER_DAYS = 30;
export const TRIAL_DAYS = FREE_TIER_DAYS;
/** D248: the trial-ending notice and email go out this many days before it ends. */
export const TRIAL_NOTICE_DAYS = 3;

/**
 * D204: where an ad may show: the place's own ZIP, chosen ZIPs, or the whole city. D248:
 * NEAR = within `reach.nearMeters` (about a mile) of the place, or of the event for an event ad.
 */
export const AD_REACH = ['OWN_ZIP', 'ZIPS', 'CITY', 'NEAR'] as const;
/** D248: boost lengths a business can pick (one ad or one event). */
export const BOOST_DAYS = [3, 7, 14] as const;
/** D204: which ZIPs Insights covers: the place's own, its own and nearby ones, or all. */
export const INSIGHTS_REACH = ['OWN_ZIP', 'NEARBY', 'ALL'] as const;

export const PLAN_ENTITLEMENTS = {
  /** Ads live at once (D167; D204: up to 5). */
  /** D278: Free 1, Standard 4, Premium 8; organizers 1. */
  'ads.live': z.number().int().min(0).max(10),
  /**
   * D278: times an ad may be made live per Jacksonville calendar month (including putting one
   * back), so free ads can't be cycled. Free 3, Standard 15, Premium 25; organizers 1. Counted in
   * `AdGoLive`; a database trigger refuses past it.
   */
  'ads.goLivesPerMonth': z.number().int().min(0).max(1000),
  /** D204: ads saved in the library (drafts and past ones count). */
  'ads.library': z.number().int().min(0).max(20),
  /** D204: where its ads may show (OWN_ZIP: set by the website, not the owner). */
  'ads.reach': z.enum(AD_REACH),
  /** D204: ZIP codes an ad may pick (for ZIPS). */
  'ads.maxZips': z.number().int().min(1).max(30),
  /** D204: the longest an ad may run, in days; null = no limit. */
  'ads.maxDays': z.number().int().min(1).max(365).nullable(),
  /** D216: an ad may carry one link button (paid plans). */
  /** D216 / D236: a link button on its ads and its events. */
  'ads.links': z.boolean(),
  /** Area counts for the place (Q29 / D179). */
  insights: z.boolean(),
  /** D204: which ZIPs Insights covers. */
  'insights.reach': z.enum(INSIGHTS_REACH),
  /** D204: ZIPs beside the place's own (for NEARBY). */
  'insights.nearbyZips': z.number().int().min(0).max(30),
  /**
   * D231 / D248: new events the account may add **per calendar month** (Jacksonville), the
   * website counts them; null = no limit. Free 5, Standard 20, Premium no limit.
   */
  'events.limit': z.number().int().min(0).max(1000).nullable(),
  /** D248: Free events (and their ads) show only near the event; paid ones everywhere. */
  /**
   * D278: upcoming or ongoing events an account may have at once (ended or deleted ones don't
   * count). Free 5, Standard 10, Premium 10; organizers 10. Replaces `events.limit` (unused now).
   */
  'events.stored': z.number().int().min(0).max(1000),
  /** D248: boosts the account may start per calendar month. D278: 0 everywhere (unused now). */
  'boosts.perMonth': z.number().int().min(0).max(31),
  /**
   * D279: boost credits a plan gives each Jacksonville calendar month (`BoostCredit` source
   * PLAN, expiring at the month's end: no carry-over). Standard 1 Standard, Premium 1 Premium.
   */
  'boosts.monthlyStandard': z.number().int().min(0).max(10),
  'boosts.monthlyPremium': z.number().int().min(0).max(10),
  /**
   * D263 (hub): stored pictures a business may keep, in MB: its events' pictures plus its own
   * AdMedia (ACTIVE). Free 250, Standard 1024, Premium 2048. The website refuses uploads past it.
   */
  'storage.maxMB': z.number().int().min(0).max(100_000),
} as const;

export type PlanEntitlementKey = keyof typeof PLAN_ENTITLEMENTS;
export type PlanEntitlements = {
  [K in PlanEntitlementKey]?: z.infer<(typeof PLAN_ENTITLEMENTS)[K]>;
};

/** What a business without a current plan gets. */
export const NO_PLAN_ENTITLEMENTS: Required<PlanEntitlements> = {
  'ads.live': 0,
  'ads.library': 0,
  'ads.reach': 'OWN_ZIP',
  'ads.maxZips': 1,
  'ads.maxDays': 7,
  'ads.links': false,
  insights: false,
  'insights.reach': 'OWN_ZIP',
  'insights.nearbyZips': 0,
  // D231: without a current plan, no new events (like ads).
  'events.limit': 0,
  'events.stored': 0,
  'ads.goLivesPerMonth': 0,
  'boosts.perMonth': 0,
  'boosts.monthlyStandard': 0,
  'boosts.monthlyPremium': 0,
  'storage.maxMB': 0,
};

export const isPlanEntitlementKey = (key: string): key is PlanEntitlementKey =>
  Object.hasOwn(PLAN_ENTITLEMENTS, key);

/**
 * A tier's rows as one object, e.g. `{ "ads.live": 3, "insights": true }`. Rows with an
 * unknown key or a value of the wrong type are left out (so a typo never grants anything).
 */
export function planEntitlements(rows: { key: string; value: unknown }[]): PlanEntitlements {
  const out: Record<string, unknown> = {};
  for (const { key, value } of rows) {
    if (!isPlanEntitlementKey(key)) continue;
    const parsed = PLAN_ENTITLEMENTS[key].safeParse(value);
    if (parsed.success) out[key] = parsed.data;
  }
  return out as PlanEntitlements;
}

/** One entitlement as the admin (or a seed) writes it: refuses unknown keys and bad values. */
export const planEntitlementInputSchema = z
  .strictObject({ key: z.string(), value: z.unknown() })
  .superRefine((e, ctx) => {
    if (!isPlanEntitlementKey(e.key)) {
      ctx.addIssue({ code: 'custom', path: ['key'], message: 'Unknown entitlement' });
      return;
    }
    if (!PLAN_ENTITLEMENTS[e.key].safeParse(e.value).success) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: 'Wrong value for this entitlement',
      });
    }
  });
