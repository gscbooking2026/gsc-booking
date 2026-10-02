import { z } from "zod";

/**
 * Why a customer cancels from the Mini App (2026-10-02). The cancel sheet
 * offers these; the server saves the pick to `bookings.external_note`.
 * "Other" carries the customer's own words as "Other: <text>".
 */
export const CANCEL_REASONS = [
  "Plans changed",
  "Booked the wrong time",
  "Weather or health",
  "Other",
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

/** How long "Other"'s own text may be — the sheet's counter and the server's
 *  check use the same figure. */
export const OTHER_REASON_MAX_LENGTH = 200;

const OTHER_PREFIX = "Other: ";

/** "Other: <text>" for Other, the choice itself otherwise. */
export function cancelReasonText(reason: CancelReason, otherText: string) {
  return reason === "Other" ? `${OTHER_PREFIX}${otherText.trim()}` : reason;
}

/** A fixed choice other than "Other", or "Other: " + 1–200 characters. */
export const cancelReasonSchema = z
  .string()
  .trim()
  .refine(
    (v) =>
      (CANCEL_REASONS as readonly string[]).includes(v)
        ? v !== "Other"
        : v.startsWith(OTHER_PREFIX) &&
          v.length > OTHER_PREFIX.length &&
          v.length <= OTHER_PREFIX.length + OTHER_REASON_MAX_LENGTH,
    { message: "Pick a reason for cancelling." },
  );
