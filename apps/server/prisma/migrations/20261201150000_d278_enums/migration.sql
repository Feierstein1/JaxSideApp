-- D278: new enum values in their own migration.
ALTER TYPE "BusinessNoticeKind" ADD VALUE 'GIFT_RECEIVED';
ALTER TYPE "BoostSource" ADD VALUE 'CREDIT';
ALTER TYPE "BoostSource" ADD VALUE 'PROMO';
