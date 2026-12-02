-- D279: plans give boost credits each month (Standard 1 Standard, Premium 1 Premium; Kenny can
-- change them in the admin portal). Credits are made by the app's daily job (source PLAN).
WITH v("code", "key", "value") AS (VALUES
  ('FREE', 'boosts.monthlyStandard', '0'), ('FREE', 'boosts.monthlyPremium', '0'),
  ('STANDARD', 'boosts.monthlyStandard', '1'), ('STANDARD', 'boosts.monthlyPremium', '0'),
  ('PREMIUM', 'boosts.monthlyStandard', '0'), ('PREMIUM', 'boosts.monthlyPremium', '1'),
  ('ORGANIZER', 'boosts.monthlyStandard', '0'), ('ORGANIZER', 'boosts.monthlyPremium', '0')
)
INSERT INTO "PlanEntitlement" ("id", "planId", "key", "value")
SELECT gen_random_uuid(), p."id", v."key", v."value"::jsonb
FROM v JOIN "Plan" p ON p."code" = v."code"
ON CONFLICT ("planId", "key") DO NOTHING;
