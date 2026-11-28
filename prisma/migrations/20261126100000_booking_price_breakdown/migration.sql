-- Price breakdown on bookings (2026-11-26): court / add-ons amount before
-- discount, the discount split between them, and the after-discount totals.
-- See the comment on the Booking model in schema.prisma for what each column
-- means.

ALTER TABLE "bookings"
  ADD COLUMN "booking_amount"   DECIMAL(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN "add_ons_amount"   DECIMAL(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN "booking_discount" DECIMAL(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN "add_ons_discount" DECIMAL(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN "booking_total"    DECIMAL(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN "add_ons_total"    DECIMAL(8,2) NOT NULL DEFAULT 0;

-- Backfill existing bookings from what is already stored:
--   add_ons_amount = sum of the booking's add-on lines
--   booking_amount = sub_total − add_ons_amount
--   discount_total is split by size over the court + coupon-applicable
--   add-ons; the add-ons get "the rest" so the two shares add up exactly.
-- Bookings made before add-ons existed have no lines, so add-ons = 0 and the
-- whole discount goes to the court.
WITH add_on_sums AS (
  SELECT "booking_id",
         SUM("amount")                                    AS amount,
         COALESCE(SUM("amount") FILTER (WHERE "coupon_applicable"), 0) AS eligible
  FROM "booking_add_ons"
  GROUP BY "booking_id"
),
base AS (
  SELECT b."id",
         b."discount_total",
         b."sub_total" - COALESCE(a.amount, 0) AS booking_amount,
         COALESCE(a.amount, 0)                 AS add_ons_amount,
         COALESCE(a.eligible, 0)               AS eligible
  FROM "bookings" b
  LEFT JOIN add_on_sums a ON a."booking_id" = b."id"
),
split AS (
  SELECT "id", "discount_total", booking_amount, add_ons_amount,
         CASE
           WHEN "discount_total" = 0 OR booking_amount + eligible <= 0 THEN 0
           ELSE ROUND("discount_total" * booking_amount / (booking_amount + eligible), 2)
         END AS booking_discount
  FROM base
)
UPDATE "bookings" b SET
  "booking_amount"   = s.booking_amount,
  "add_ons_amount"   = s.add_ons_amount,
  "booking_discount" = s.booking_discount,
  "add_ons_discount" = s."discount_total" - s.booking_discount,
  "booking_total"    = s.booking_amount - s.booking_discount,
  "add_ons_total"    = s.add_ons_amount - (s."discount_total" - s.booking_discount)
FROM split s
WHERE s."id" = b."id";
