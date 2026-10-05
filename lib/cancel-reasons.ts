import { z } from "zod";

/**
 * Why a customer cancels from the Mini App. The cancel sheet offers these;
 * the server saves the pick to `bookings.cancel_reason` and the customer's
 * own words, if any, to `bookings.cancel_note` (2026-10-05 — both used to be
 * one `external_note`, with "Other" carried as "Other: <text>").
 */
export const CANCEL_REASONS = [
  "Plans changed",
  "Booked the wrong time",
  "Weather or health",
  "Other",
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

/** How long the note may be — the sheet's counter and the server's check use
 *  the same figure. */
export const CANCEL_NOTE_MAX_LENGTH = 200;

/** The cancel request: a reason from the list and a note — both required
 *  (2026-10-05). The note is trimmed, so whitespace alone doesn't count. */
export const cancelBodySchema = z.object({
  reason: z.enum(CANCEL_REASONS),
  note: z
    .string()
    .trim()
    .min(1, "Tell us why you're cancelling.")
    .max(CANCEL_NOTE_MAX_LENGTH),
});
