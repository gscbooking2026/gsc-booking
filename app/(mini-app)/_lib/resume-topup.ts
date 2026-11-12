/** What this card needs to know about a top-up waiting on the bank. The QR
 *  fields the sheet used to carry are gone with the QR itself — every top-up
 *  is paid out at ABA's own checkout now, so `tranId` (the reference
 *  /pay/open reopens) is the only handle that matters. */
export type TopUpCheckout = {
  tranId: string;
  amount: number;
  /** Nullable on the resumed path, where the row is read back without its
   *  package. Never rendered for a resumed checkout — defaulting the absence
   *  to 0 would reintroduce the exact null-becomes-0 conflation
   *  settlePayment's own creditsGranted guard exists to prevent
   *  (lib/core/payments.ts). */
  credits: number | null;
  /** When ABA's QR stops being payable (2026-09-29): the confirming screen
   *  closes itself at this moment. Absent/null falls back to the poll's own
   *  expired-grace close. */
  expiresAtMs?: number | null;
  /** Phones only (2026-11-10): ABA's `abamobilebank://` link, opened by
   *  AbaHandoff with ABA's QR sheet (2026-11-12). Absent on desktop (ABA's
   *  popup) and on a resumed top-up, which only waits. */
  deeplink?: string | null;
  /** iPhone: Pay already opened the ABA app from its tap (2026-11-12). */
  appOpened?: boolean;
};

/**
 * Whether the confirming card should ask the server for an unsettled top-up.
 *
 * Deliberately a function of what the card currently HOLDS, never of what it
 * has previously ATTEMPTED — and that distinction is the whole point of this
 * being a named, tested function rather than an `if` in the effect.
 *
 * The version this replaced latched: a `resumeAttemptedRef` set to true
 * before the fetch was awaited. React 19's StrictMode mounts, unmounts and
 * remounts a component on mount, so the first run's cleanup cancelled the
 * in-flight lookup and the second run read the latch as already-true and
 * never re-issued it. The open payment was fetched, found, and thrown away;
 * the card never appeared. Caught by running the app, not by any test —
 * hence the test that now pins it (resume-topup.test.ts).
 *
 * A predicate in this shape cannot latch: re-running the effect after a
 * cancelled attempt sees the same empty state and asks again. `dismissed` is
 * what makes that safe — it is the one piece of "already happened" the card
 * does keep, so a re-runnable effect can't resurrect a card the customer
 * just closed.
 */
export function shouldAttemptResume({
  checkout,
  resumed,
  dismissed,
}: {
  /** The top-up this session started, handed down by the parent. */
  checkout: TopUpCheckout | null;
  /** One already adopted from the server by an earlier run. */
  resumed: TopUpCheckout | null;
  /** Whether the customer closed the card. */
  dismissed: boolean;
}): boolean {
  return !checkout && !resumed && !dismissed;
}
