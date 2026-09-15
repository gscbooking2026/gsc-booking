import { createHmac, randomInt } from "node:crypto";

/**
 * ABA PayWay protocol client. Ported from vt-api-payway's
 * src/lib/payment/payway/payway.service.ts, with its NestJS DI, axios and
 * dayjs dependencies dropped and four of its bugs fixed — see
 * docs/superpowers/specs/2026-09-15-aba-payway-design.md section 3.
 *
 * Nothing here touches Prisma or next/*: this file knows the wire protocol and
 * nothing about what a payment means to us. That boundary is what lets the
 * hashing and status mapping be unit-tested without a database.
 */

/**
 * PayWay's req_time, documented as UTC YYYYMMDDHHmmss.
 *
 * Hand-formatted rather than delegated to a format string: the reference's
 * dayjs pattern "YYYYMMDDHms" used unpadded H/m/s, so 09:05:03 produced the
 * 11-character "20260915953". PayWay recomputes the hash over whatever we
 * send, so a short timestamp is not a cosmetic issue — it is a rejected
 * transaction with an opaque "wrong hash" code.
 */
export function formatReqTime(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    String(now.getUTCFullYear()) +
    pad(now.getUTCMonth() + 1) +
    pad(now.getUTCDate()) +
    pad(now.getUTCHours()) +
    pad(now.getUTCMinutes()) +
    pad(now.getUTCSeconds())
  );
}

/**
 * The field order PayWay concatenates for a purchase request's hash. This is
 * protocol, not preference — PayWay rebuilds the same string server-side and
 * rejects a mismatch, so reordering this array breaks every transaction.
 */
export const CREATE_TRANSACTION_HASH_ORDER = [
  "req_time", "merchant_id", "tran_id", "amount", "items", "ctid",
  "firstname", "lastname", "email", "phone", "type", "payment_option",
  "return_url", "cancel_url", "continue_success_url", "return_deeplink",
  "currency", "custom_fields", "return_params", "lifetime",
] as const;

/** check-transaction-2 and transaction-detail hash only these three. */
export const CHECK_TRANSACTION_HASH_ORDER = [
  "req_time", "merchant_id", "tran_id",
] as const;

/**
 * HMAC-SHA512 over the named fields concatenated in order, base64-encoded.
 *
 * Takes the same `Record<string, string>` that gets posted, rather than a
 * request object stringified separately — the reference hashed one
 * representation and sent another, which agrees only as long as every value
 * happens to stringify identically on both sides.
 */
export function hashFields(
  fields: Record<string, string>,
  order: readonly string[],
  apiKey: string,
): string {
  const payload = order.map((key) => fields[key] ?? "").join("");
  return createHmac("sha512", apiKey).update(payload).digest("base64");
}

export type PaywayStatus =
  | "approved" | "created" | "pending" | "declined"
  | "refunded" | "cancelled" | "wrong-hash" | "not-found" | "error";

/**
 * PayWay's payment_status_code, per their documented table.
 *
 * `isApproved` is deliberately a separate boolean rather than a
 * `status === "approved"` check at each call site: this is the single
 * predicate that decides whether money moves, and it should be impossible to
 * get subtly wrong by comparing against a misspelled string.
 */
export function mapStatusCode(
  code: number | null | undefined,
): { status: PaywayStatus; isApproved: boolean } {
  switch (code) {
    case 0: return { status: "approved", isApproved: true };
    case 1: return { status: "created", isApproved: false };
    case 2: return { status: "pending", isApproved: false };
    case 3: return { status: "declined", isApproved: false };
    case 4: return { status: "refunded", isApproved: false };
    case 5: return { status: "wrong-hash", isApproved: false };
    case 6: return { status: "not-found", isApproved: false };
    case 7: return { status: "cancelled", isApproved: false };
    default: return { status: "error", isApproved: false };
  }
}

const TRAN_ID_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * Our reference for a transaction — "TP-260915-K3F9QX2M", 18 characters,
 * inside PayWay's 20-character tran_id cap with room for the BK- prefix
 * phase 2 uses at the same length.
 *
 * Random rather than a running series like booking numbers: a payment
 * reference has no reason to be human-readable (staff see Payment.uuid and
 * the booking number), and randomness removes the read-highest-then-retry
 * collision loop `withBookingNo` needs instead of handling it.
 */
export function generateTranId(prefix: "TP" | "BK", now: Date = new Date()): string {
  const yymmdd = formatReqTime(now).slice(2, 8);
  const suffix = Array.from(
    { length: 8 },
    () => TRAN_ID_ALPHABET[randomInt(0, TRAN_ID_ALPHABET.length)],
  ).join("");
  return `${prefix}-${yymmdd}-${suffix}`;
}
