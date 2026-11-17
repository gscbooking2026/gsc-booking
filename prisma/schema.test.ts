import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const schema = readFileSync(join(__dirname, "schema.prisma"), "utf8");

function fieldLine(model: string, field: string): string {
  const body = schema.split(`model ${model} {`)[1]?.split("\n}")[0] ?? "";
  const line = body.split("\n").find((l) => l.trim().startsWith(`${field} `));
  if (!line) throw new Error(`${model}.${field} not found in schema.prisma`);
  return line;
}

/**
 * Both of these hold variable-length values ABA builds out of the EMV KHQR
 * payload, and neither is ever filtered on, ordered by, or indexed — so a
 * length cap buys nothing and costs a write.
 *
 * Measured against the PayWay sandbox on 2026-09-17: `checkout_qr_url` came
 * back at 2973 characters (the page URL carries a base64 blob holding the QR
 * payload, the merchant summary and an auth token), and `abapay_deeplink` at
 * 295. The first was capped at VARCHAR(1024) on the way in, which Postgres
 * refused with P2000 — and because both fields are written in a single
 * `update`, the refusal took the deeplink down with it even though it fit.
 * The customer's checkout still opened (the write is best-effort) but
 * /pay/open had nothing to redirect to and answered 404.
 */
describe("Payment's ABA hand-off columns", () => {
  it.each(["abaCheckoutUrl", "abaDeeplink"])(
    "%s is unbounded text, never a capped VarChar",
    (field) => {
      const line = fieldLine("Payment", field);

      expect(line).toContain("@db.Text");
      expect(line).not.toMatch(/@db\.VarChar/);
    },
  );
});

/**
 * Booking number uniqueness. The first modify (removed 2026-10-22) left no
 * modification or allocation tables behind. Since modify v2 (2026-11-12) a
 * number is unique PER VERSION — one row per (no, modified_count), failed
 * attempts excluded (the partial index bookings_no_version_key, in SQL); see
 * "Booking modify v2 columns" below.
 */
describe("Booking number uniqueness", () => {

  it("has no modification or allocation models left", () => {
    expect(schema).not.toMatch(/model BookingModification\b/);
    expect(schema).not.toMatch(/model BookingPaymentAllocation\b/);
    expect(schema).not.toContain("modificationCount");
    expect(schema).not.toContain("modifiedFromId");
  });
});

describe("Booking modify v2 columns", () => {
  it("has referenceBookingId as nullable BigInt and modifiedCount default 0", () => {
    expect(fieldLine("Booking", "referenceBookingId")).toMatch(/BigInt\?\s+@map\("reference_booking_id"\)/);
    expect(fieldLine("Booking", "modifiedCount")).toMatch(/Int\s+@default\(0\)\s+@map\("modified_count"\)/);
  });
  it("no is no longer unique on its own (partial index lives in SQL)", () => {
    expect(fieldLine("Booking", "no")).not.toContain("@unique");
  });
  it("has previousSession as nullable Json (a replaced row's old session)", () => {
    expect(fieldLine("Booking", "previousSession")).toMatch(/Json\?\s+@map\("previous_session"\)/);
  });
});
