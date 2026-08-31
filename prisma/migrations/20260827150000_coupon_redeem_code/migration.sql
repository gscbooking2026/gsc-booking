-- The coupon column staff type in to redeem a promotion is now named "redeem_code"
-- so it reads unambiguously next to the other "code" columns (courts, games,
-- permissions). Guarded so a database already on the new name is a no-op.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'coupons' AND column_name = 'code'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'coupons' AND column_name = 'redeem_code'
  ) THEN
    ALTER TABLE "coupons" RENAME COLUMN "code" TO "redeem_code";
  END IF;
END $$;

-- Keep the unique index on the Prisma default name for the renamed column, so a
-- later `prisma migrate dev` doesn't see the old name as drift.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'coupons_code_key')
     AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'coupons_redeem_code_key') THEN
    ALTER INDEX "coupons_code_key" RENAME TO "coupons_redeem_code_key";
  END IF;
END $$;
