/**
 * What a booking change (`booking_modifications.status`) is called once it
 * went through (user, 2026-10-20) — by which way the money moved:
 *  - `paid`: it cost more, and the customer paid the difference
 *  - `refunded`: it cost less, and the difference went back to credit
 *  - `modified`: same price, only the session moved
 * (`applied` until 2026-10-20.) A change that didn't go through stays
 * `pending`, `credited` (paid, but couldn't be made — the money became
 * credit) or `failed`.
 *
 * Pure, no Prisma: the admin's Modify history filters on it too.
 */
export const DONE_MODIFICATION_STATUSES = ["paid", "refunded", "modified"] as const;

export type DoneModificationStatus = (typeof DONE_MODIFICATION_STATUSES)[number];

export function doneModificationStatus(difference: number): DoneModificationStatus {
  if (difference > 0) return "paid";
  if (difference < 0) return "refunded";
  return "modified";
}

/** Whether a change went through, whichever way its money moved. */
export function isDoneModification(status: string): boolean {
  return (DONE_MODIFICATION_STATUSES as readonly string[]).includes(status);
}
