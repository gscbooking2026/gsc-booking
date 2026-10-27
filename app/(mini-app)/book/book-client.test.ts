import { describe, expect, it } from "vitest";
import { translate } from "../_i18n/translate";
import {
  EXPIRED_GRACE_MS,
  POLL_INTERVAL_MS,
  creditedScreenCopy,
  hasExhaustedExpiredGrace,
  isTerminalBookingPaymentStatus,
  paymentTotalRow,
} from "./book-client";

// Pins the one rule that nearly shipped wrong in Phase 1's top-up sheet and
// must not be re-broken here: `expired` is claimable (settlePayment can still
// land it — see claimableStatesFor in lib/core/payments.ts), so it is NOT a
// terminal poll status for the booking-payment confirming screen. Only a
// server-confirmed or server-failed verdict ends the poll.
describe("isTerminalBookingPaymentStatus", () => {
  it("is true for confirmed", () => {
    expect(isTerminalBookingPaymentStatus("confirmed")).toBe(true);
  });

  it("is true for failed", () => {
    expect(isTerminalBookingPaymentStatus("failed")).toBe(true);
  });

  it("is false for expired — stays claimable, keep polling (just more calmly)", () => {
    expect(isTerminalBookingPaymentStatus("expired")).toBe(false);
  });

  it("is false for pending", () => {
    expect(isTerminalBookingPaymentStatus("pending")).toBe(false);
  });

  it("is false for an unrecognized status", () => {
    expect(isTerminalBookingPaymentStatus("unknown")).toBe(false);
  });
});

// Item 3: the spec (docs/superpowers/specs/2026-09-17-split-payment-booking-design.md,
// UI section) puts the bank amount IN the bold total row. As shipped, the bold
// row was the GROSS total sitting directly under a "−$15.00" credits line, so
// the biggest number on screen was the amount before the deduction — a
// customer reading it would not believe their credits had been applied.
//
// Not a component test (this repo's vitest runs a node environment with no
// jsdom, deliberately): the decision is a pure function, tested as one, and
// the JSX below just renders what it returns.
describe("paymentTotalRow", () => {
  it("is the bank half when a bank remainder is owed", () => {
    // A $24 booking with $15 of credit: the bold row is the $9 actually due
    // now, never the $24 the booking costs before credits. "Total" names that
    // net figure — the card has no gross-total row for it to be confused with.
    expect(paymentTotalRow(9, 24)).toEqual({ label: "book.summary.total", amount: 9 });
  });

  it("falls back to the whole payable when nothing is owed to the bank", () => {
    expect(paymentTotalRow(0, 24)).toEqual({ label: "book.summary.total", amount: 24 });
  });

  it("handles a $0 booking — a coupon covering everything", () => {
    expect(paymentTotalRow(0, 0)).toEqual({ label: "book.summary.total", amount: 0 });
  });

  it("labels the row 'Total' whichever figure it shows", () => {
    // One constant word, by the client's call: the row is the last number the
    // customer reads, and a label that changes shape underneath it makes them
    // re-parse the row. What the credits did is stated on the credits line.
    expect(paymentTotalRow(9, 24).label).toBe("book.summary.total");
    expect(paymentTotalRow(0, 24).label).toBe("book.summary.total");
    expect(translate("en", paymentTotalRow(9, 24).label)).toBe("Total");
  });

  it("treats a one-cent remainder as a bank payment, not as paid with credits", () => {
    // PayWay accepts $0.01 (measured against the sandbox — see
    // lib/core/payment-split.ts), so this really does open a checkout.
    expect(paymentTotalRow(0.01, 24)).toEqual({ label: "book.summary.total", amount: 0.01 });
  });
});

// Item 2: two different things land the customer on the "you've been
// credited" screen, and the copy used to assert the commoner one in both
// cases — telling a customer whose hold was perfectly fine that it "lapsed",
// and not telling them the thing they would most want to know: their credits
// were never taken.
describe("creditedScreenCopy", () => {
  const en = (key: Parameters<typeof translate>[1]) => translate("en", key);
  const km = (key: Parameters<typeof translate>[1]) => translate("km", key);

  it("hold-expired copy says it lapsed (EN)", () => {
    const c = creditedScreenCopy("hold-expired");
    expect(en(c.body)).toMatch(/lapsed/);
    expect(en(c.detail!.label)).toBe("Reason");
    expect(en(c.detail!.value)).toBe("Hold expired before payment confirmed");
  });

  it("never claims a hold expired when the balance was spent elsewhere", () => {
    const copy = creditedScreenCopy("balance-spent");
    expect(en(copy.body)).not.toMatch(/laps|expir/i);
    expect(copy.detail ? en(copy.detail.value) : "").not.toMatch(/laps|expir/i);
  });

  it("tells the balance-spent customer their credits were not taken", () => {
    const copy = creditedScreenCopy("balance-spent");
    expect(`${en(copy.body)} ${en(copy.detail!.label)} ${en(copy.detail!.value)}`).toMatch(/credits/i);
    expect(en(copy.body)).toMatch(/didn't take|weren't taken|not taken|still/i);
  });

  it("asserts no cause at all when the reason is unknown", () => {
    // A credited outcome whose cause this client doesn't recognise — a ledger
    // action written by a future path, or by staff. Still the right screen;
    // still no invented explanation.
    const copy = creditedScreenCopy(null);
    expect(en(copy.body)).not.toMatch(/laps|expir|spent/i);
    expect(copy.detail).toBeNull();
  });

  it("gives every case a non-empty body", () => {
    for (const reason of ["hold-expired", "balance-spent", null] as const) {
      expect(en(creditedScreenCopy(reason).body).length).toBeGreaterThan(0);
    }
  });

  it("every reason has Khmer copy, different per reason", () => {
    const bodies = (["hold-expired", "balance-spent", null] as const).map((r) =>
      translate("km", creditedScreenCopy(r).body),
    );
    bodies.forEach((b) => expect(b).not.toMatch(/[A-Za-z]{3}/));
    expect(new Set(bodies).size).toBe(3);
  });

  it("in Khmer too, only the hold-expired copy says anything expired", () => {
    // ផុតកំណត់ is the glossary's "expired".
    expect(km(creditedScreenCopy("hold-expired").body)).toMatch(/ផុតកំណត់/);
    expect(km(creditedScreenCopy("balance-spent").body)).not.toMatch(/ផុតកំណត់/);
    expect(km(creditedScreenCopy("balance-spent").detail!.value)).not.toMatch(/ផុតកំណត់/);
    expect(km(creditedScreenCopy(null).body)).not.toMatch(/ផុតកំណត់/);
    // ...and the balance-spent customer still hears about their credit (ក្រេឌីត).
    expect(km(creditedScreenCopy("balance-spent").body)).toMatch(/ក្រេឌីត/);
  });
});

// `expired` is not terminal (above) — but that used to mean the confirming
// screen polled forever, spinner and all, telling the customer "no need to do
// anything; this screen updates by itself" when in fact
// `expireStaleBookingHolds` had already deleted the booking's slots and
// released the court. Nothing they waited for could give that court back.
//
// So the poll keeps the non-terminal reading and bounds the WAIT instead: a
// short grace window past the first `expired` read, to catch a payment that
// settles within seconds of the cutoff, and then the screen resolves. Same
// principle as RESUMABLE_BOOKING_PAYMENT_MAX_AGE_MINUTES in
// lib/core/payments.ts — about not holding someone hostage in the UI, never
// about abandoning the money, which the push-back webhook still settles.
describe("hasExhaustedExpiredGrace", () => {
  it("has not started until a poll has actually read expired", () => {
    // The overwhelmingly common case: pending polls, no expiry seen. A null
    // mark must never resolve the screen, however long it has been open.
    expect(hasExhaustedExpiredGrace(null, 0)).toBe(false);
    expect(hasExhaustedExpiredGrace(null, Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it("keeps waiting inside the window", () => {
    expect(hasExhaustedExpiredGrace(1_000, 1_000)).toBe(false);
    expect(hasExhaustedExpiredGrace(1_000, 1_000 + EXPIRED_GRACE_MS - 1)).toBe(false);
  });

  it("gives up once the window is exactly used up", () => {
    expect(hasExhaustedExpiredGrace(1_000, 1_000 + EXPIRED_GRACE_MS)).toBe(true);
  });

  it("gives up past the window", () => {
    expect(hasExhaustedExpiredGrace(1_000, 1_000 + EXPIRED_GRACE_MS * 10)).toBe(true);
  });

  it("keeps waiting if the clock jumps backwards", () => {
    // A device clock correcting itself mid-checkout must not resolve the
    // screen early — the elapsed figure goes negative, which is not exhausted.
    expect(hasExhaustedExpiredGrace(10 * EXPIRED_GRACE_MS, 0)).toBe(false);
  });

  it("leaves room for at least one more poll before giving up", () => {
    // A grace shorter than the poll interval would resolve on the very same
    // read that first saw `expired`, making the window meaningless.
    expect(EXPIRED_GRACE_MS).toBeGreaterThan(POLL_INTERVAL_MS);
  });
});
