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
 * Modify = cancel + new booking (2026-10-16): a change keeps the booking
 * number, so the old row and its replacement share `no`. They differ in
 * `modificationCount` (0, 1, 2), which is what makes the pair unique.
 */
describe("Booking number uniqueness", () => {
  it("is unique together with modificationCount, not alone", () => {
    expect(fieldLine("Booking", "no")).not.toContain("@unique");
    const body = schema.split("model Booking {")[1]?.split("\n}")[0] ?? "";
    expect(body).toContain("@@unique([no, modificationCount])");
  });

  it("links a replacement to the booking it replaced, at most once", () => {
    expect(fieldLine("Booking", "modifiedFromId")).toContain("@unique");
    expect(fieldLine("BookingModification", "newBookingId")).toContain("@unique");
  });
});
