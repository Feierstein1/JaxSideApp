-- D279: a plan's monthly boost credits (their own migration: a new enum value can't be used in
-- the same transaction that adds it).
ALTER TYPE "BoostCreditSource" ADD VALUE IF NOT EXISTS 'PLAN';
