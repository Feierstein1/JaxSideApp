-- D278: new tiers and money rules (Kenny 2026-12-01): limits, go-lives, organizer settings,
-- boost kinds and credits, promo code kinds.

-- CreateEnum
CREATE TYPE "PromoCodeKind" AS ENUM ('PLAN', 'BOOST');

-- CreateEnum
CREATE TYPE "BoostKind" AS ENUM ('STANDARD', 'PREMIUM');

-- CreateEnum
CREATE TYPE "BoostCreditSource" AS ENUM ('LAUNCH', 'GIFT', 'PROMO');

-- DropForeignKey
ALTER TABLE "PromoCode" DROP CONSTRAINT "PromoCode_planId_fkey";

-- AlterTable
ALTER TABLE "PromoCode" ADD COLUMN     "boostCount" INTEGER,
ADD COLUMN     "boostKind" "BoostKind",
ADD COLUMN     "kind" "PromoCodeKind" NOT NULL DEFAULT 'PLAN',
ALTER COLUMN "planId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Boost" ADD COLUMN     "kind" "BoostKind",
ADD COLUMN     "zips" CHAR(5)[] DEFAULT ARRAY[]::CHAR(5)[];

-- CreateTable
CREATE TABLE "AdGoLive" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "adId" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdGoLive_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoostCredit" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "kind" "BoostKind" NOT NULL,
    "source" "BoostCreditSource" NOT NULL,
    "givenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "boostId" UUID,
    "promoCodeId" UUID,
    "grantedByAdminId" UUID,

    CONSTRAINT "BoostCredit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdGoLive_accountId_at_idx" ON "AdGoLive"("accountId", "at");

-- CreateIndex
CREATE INDEX "AdGoLive_adId_idx" ON "AdGoLive"("adId");

-- CreateIndex
CREATE UNIQUE INDEX "BoostCredit_boostId_key" ON "BoostCredit"("boostId");

-- CreateIndex
CREATE INDEX "BoostCredit_accountId_expiresAt_idx" ON "BoostCredit"("accountId", "expiresAt");

-- CreateIndex
CREATE INDEX "BoostCredit_promoCodeId_idx" ON "BoostCredit"("promoCodeId");

-- AddForeignKey
ALTER TABLE "PromoCode" ADD CONSTRAINT "PromoCode_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdGoLive" ADD CONSTRAINT "AdGoLive_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "BusinessAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdGoLive" ADD CONSTRAINT "AdGoLive_adId_fkey" FOREIGN KEY ("adId") REFERENCES "Ad"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoostCredit" ADD CONSTRAINT "BoostCredit_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "BusinessAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoostCredit" ADD CONSTRAINT "BoostCredit_boostId_fkey" FOREIGN KEY ("boostId") REFERENCES "Boost"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoostCredit" ADD CONSTRAINT "BoostCredit_promoCodeId_fkey" FOREIGN KEY ("promoCodeId") REFERENCES "PromoCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Promo codes (D278): each code once per account (was one code per account, ever); a BOOST code's
-- redemption has no subscription.
DROP INDEX "PromoRedemption_accountId_key";
ALTER TABLE "PromoRedemption" ALTER COLUMN "subscriptionId" DROP NOT NULL;
CREATE UNIQUE INDEX "PromoRedemption_codeId_accountId_key" ON "PromoRedemption"("codeId", "accountId");
CREATE INDEX "PromoRedemption_accountId_idx" ON "PromoRedemption"("accountId");

-- Boosts (D278): a month or until the event ends, whichever is first (no more 3 / 7 / 14 days);
-- a Standard boost names 1 or 2 ZIPs, a Premium one none (all of Jacksonville).
ALTER TABLE "Boost" ALTER COLUMN "zips" SET NOT NULL;
ALTER TABLE "Boost" DROP CONSTRAINT "Boost_days";
ALTER TABLE "Boost" DROP CONSTRAINT "Boost_ends";
ALTER TABLE "Boost" ADD CONSTRAINT "Boost_length"
  CHECK ("days" BETWEEN 1 AND 31 AND "endsAt" > "startsAt" AND "endsAt" <= "startsAt" + interval '31 days');
ALTER TABLE "Boost" ADD CONSTRAINT "Boost_kind_zips"
  CHECK (("kind" = 'STANDARD' AND cardinality("zips") BETWEEN 1 AND 2)
      OR ("kind" IS DISTINCT FROM 'STANDARD' AND cardinality("zips") = 0));

-- Promo codes: a PLAN code names a plan; a BOOST code gives 1-20 credits of a kind (its `days`
-- is how long the credits last).
ALTER TABLE "PromoCode" ADD CONSTRAINT "PromoCode_kind_fields"
  CHECK (("kind" = 'PLAN' AND "planId" IS NOT NULL AND "boostKind" IS NULL AND "boostCount" IS NULL)
      OR ("kind" = 'BOOST' AND "planId" IS NULL AND "boostKind" IS NOT NULL
          AND "boostCount" BETWEEN 1 AND 20));

-- Boost credits: expire after they're given; a used one says when.
ALTER TABLE "BoostCredit" ADD CONSTRAINT "BoostCredit_dates"
  CHECK ("expiresAt" > "givenAt" AND ("boostId" IS NULL OR "usedAt" IS NOT NULL));

-- Go-lives (D278): each time an ad becomes live, a row; past the plan's monthly number, refused.
CREATE OR REPLACE FUNCTION ad_go_live() RETURNS trigger AS $$
DECLARE
  allowed INT;
  used INT;
  local_month TIMESTAMP;
  month_from TIMESTAMPTZ;
  month_to TIMESTAMPTZ;
BEGIN
  IF NEW.status <> 'APPROVED' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'APPROVED' THEN
      RETURN NEW;
    END IF;
  END IF;
  -- One change to a business's ad slots at a time (the same lock as the app and the website).
  PERFORM pg_advisory_xact_lock(hashtext('ad-slots:' || NEW."accountId"::text));
  SELECT (pe.value #>> '{}')::int INTO allowed
  FROM "Subscription" s
  JOIN "PlanEntitlement" pe ON pe."planId" = s."planId" AND pe.key = 'ads.goLivesPerMonth'
  WHERE s."accountId" = NEW."accountId"
    AND s.status IN ('TRIALING', 'ACTIVE', 'PAST_DUE')
    AND s."startsAt" <= now()
    AND (s."endsAt" IS NULL OR s."endsAt" > now())
  LIMIT 1;
  IF allowed IS NULL THEN
    allowed := 0;
  END IF;
  local_month := date_trunc('month', now() AT TIME ZONE 'America/New_York');
  month_from := local_month AT TIME ZONE 'America/New_York';
  month_to := (local_month + interval '1 month') AT TIME ZONE 'America/New_York';
  SELECT count(*) INTO used FROM "AdGoLive" g
  WHERE g."accountId" = NEW."accountId" AND g."at" >= month_from AND g."at" < month_to;
  IF used >= allowed THEN
    RAISE EXCEPTION 'No go-lives left this month (% of %)', used, allowed
      USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO "AdGoLive" ("id", "accountId", "adId", "at")
  VALUES (gen_random_uuid(), NEW."accountId", NEW.id, now());
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Ad_go_live" AFTER INSERT OR UPDATE OF status ON "Ad"
FOR EACH ROW EXECUTE FUNCTION ad_go_live();

-- Plans (D278, Kenny 2026-12-01). Premium runs 8 live ads, so the old column's cap rises.
ALTER TABLE "Plan" DROP CONSTRAINT "Plan_live_ad_limit";
ALTER TABLE "Plan" ADD CONSTRAINT "Plan_live_ad_limit" CHECK ("liveAdLimit" BETWEEN 0 AND 10);
INSERT INTO "Plan" ("id", "name", "code", "rank", "durationDays", "liveAdLimit", "includesInsights", "active", "createdAt")
SELECT gen_random_uuid(), 'Event organizer', 'ORGANIZER', 0, NULL, 1, false, true, now()
WHERE NOT EXISTS (SELECT 1 FROM "Plan" WHERE "code" = 'ORGANIZER');
WITH v ("code", "key", "value") AS (VALUES
  ('FREE', 'events.stored', '5'), ('FREE', 'ads.live', '1'), ('FREE', 'ads.goLivesPerMonth', '3'),
  ('FREE', 'ads.library', '20'), ('FREE', 'ads.reach', '"NEAR"'), ('FREE', 'ads.maxZips', '1'),
  ('FREE', 'ads.links', 'false'), ('FREE', 'insights', 'false'), ('FREE', 'boosts.perMonth', '0'),
  ('STANDARD', 'events.stored', '10'), ('STANDARD', 'ads.live', '4'),
  ('STANDARD', 'ads.goLivesPerMonth', '15'), ('STANDARD', 'ads.library', '20'),
  ('STANDARD', 'ads.reach', '"ZIPS"'), ('STANDARD', 'ads.maxZips', '2'),
  ('STANDARD', 'ads.links', 'true'), ('STANDARD', 'insights', 'true'),
  ('STANDARD', 'boosts.perMonth', '0'),
  ('PREMIUM', 'events.stored', '10'), ('PREMIUM', 'ads.live', '8'),
  ('PREMIUM', 'ads.goLivesPerMonth', '25'), ('PREMIUM', 'ads.library', '20'),
  ('PREMIUM', 'ads.reach', '"CITY"'), ('PREMIUM', 'ads.maxZips', '30'),
  ('PREMIUM', 'ads.links', 'true'), ('PREMIUM', 'insights', 'true'),
  ('PREMIUM', 'boosts.perMonth', '0'),
  ('ORGANIZER', 'events.stored', '10'), ('ORGANIZER', 'ads.live', '1'),
  ('ORGANIZER', 'ads.goLivesPerMonth', '1'), ('ORGANIZER', 'ads.library', '20'),
  ('ORGANIZER', 'ads.reach', '"ZIPS"'), ('ORGANIZER', 'ads.maxZips', '1'),
  ('ORGANIZER', 'ads.maxDays', 'null'), ('ORGANIZER', 'ads.links', 'false'),
  ('ORGANIZER', 'insights', 'false'), ('ORGANIZER', 'insights.reach', '"OWN_ZIP"'),
  ('ORGANIZER', 'insights.nearbyZips', '0'), ('ORGANIZER', 'boosts.perMonth', '0'),
  ('ORGANIZER', 'storage.maxMB', '250'), ('ORGANIZER', 'events.limit', 'null')
)
INSERT INTO "PlanEntitlement" ("id", "planId", "key", "value")
SELECT gen_random_uuid(), p."id", v."key", v."value"::jsonb
FROM v JOIN "Plan" p ON p."code" = v."code"
ON CONFLICT ("planId", "key") DO UPDATE SET "value" = EXCLUDED."value";
-- `events.reach` (D248) is gone: every approved event is on the calendar.
DELETE FROM "PlanEntitlement" WHERE "key" = 'events.reach';
UPDATE "Plan" SET "liveAdLimit" = 1, "includesInsights" = false WHERE "code" = 'FREE';
UPDATE "Plan" SET "liveAdLimit" = 4, "includesInsights" = true WHERE "code" = 'STANDARD';
UPDATE "Plan" SET "liveAdLimit" = 8, "includesInsights" = true WHERE "code" = 'PREMIUM';

-- Organizers have no subscription to choose any more: their current one ends and they're on
-- ORGANIZER (no end).
UPDATE "Subscription" s SET "status" = 'CANCELLED', "cancelledAt" = now(), "endsAt" = now(),
  "cancelReason" = 'D278: organizers use the organizer settings'
FROM "BusinessAccount" a
WHERE a.id = s."accountId" AND a."kind" = 'ORGANIZER'
  AND s."status" IN ('TRIALING', 'ACTIVE', 'PAST_DUE');
INSERT INTO "Subscription" ("id", "accountId", "planId", "status", "source", "startsAt", "createdAt")
SELECT gen_random_uuid(), a.id, p.id, 'ACTIVE', 'FREE_PLAN', now(), now()
FROM "BusinessAccount" a JOIN "Plan" p ON p."code" = 'ORGANIZER'
WHERE a."kind" = 'ORGANIZER' AND a."createdById" IS NULL AND a."revokedAt" IS NULL;
