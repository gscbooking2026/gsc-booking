import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  debitCustomerCreditTx,
  InsufficientCreditError,
  topUpCustomerCreditTx,
} from "@/lib/core/customers";
import { notifyBookingConfirmed, notifyBookingModified } from "@/lib/core/booking-notice";
import { notifyTopUpSucceeded } from "@/lib/core/topup-notice";
import { notifyPaymentCredited } from "@/lib/core/credit-notice";
import { applyModificationTx } from "@/lib/core/booking-modifications";
import {
  checkTransaction,
  createTransaction,
  generateTranId,
  getTransactionDetail,
  mapStatusCode,
  PaywayError,
} from "@/lib/payments/payway";
import { BOOKING_HOLD_MINUTES } from "@/lib/core/bookings";
import { isDoneModification } from "@/lib/core/modification-status";

/** How long a top-up checkout stays payable. No court is being held, so this
 *  is only about not leaving pending rows around forever. */
export const TOPUP_LIFETIME_MINUTES = 3;

/** How long after a top-up checkout expires GET /api/customer/payments/open
 *  still resumes it: exactly the confirming card's own grace window
 *  (`EXPIRED_GRACE_MS` in app/(mini-app)/_lib/payment-poll.ts — pinned equal
 *  by a test), so once the card gives up, no later visit brings it back.
 *  Unbounded, an unpaid top-up that merely expired spun on every visit to My
 *  Bookings; bounded by age instead of expiry, it still came back after the
 *  card had given up (both on-device, 2026-09-24). Purely a UI bound — a
 *  payment that did go through still settles via the push-back webhook or
 *  staff, and lands in the balance. */
export const RESUMABLE_TOPUP_GRACE_MS = 60_000;

/** Carries an HTTP status so route handlers can map it without re-deciding —
 *  the same shape `BookingError` uses in lib/core/bookings.ts.
 *
 *  Invariant: `message` is always text safe to show a customer verbatim.
 *  Every throw site must use a fixed, generic string — never interpolate a
 *  caught error's message, an env var name, a URL, or an upstream status.
 *  Send that detail to `console.error` instead. This is what lets a route
 *  handler forward `PaymentError.message` without re-checking each case. */
export class PaymentError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "PaymentError";
  }
}

export const topupInputSchema = z.object({
  creditPackageId: z.string().min(1, "Credit package is required"),
  paymentOption: z.enum(["abapay_khqr", "abapay_khqr_deeplink"]),
});

export type TopupInput = z.infer<typeof topupInputSchema>;

/**
 * Which payment states a settlement is allowed to claim.
 *
 * An expired top-up stays claimable: the customer paid, and our timer lapsing
 * doesn't unmake that.
 *
 * An expired *booking* payment also stays claimable, but for a different
 * reason and with a different outcome. Whether the court is still available
 * is not decided here — it is decided by the nested `tx.booking.updateMany`
 * inside `settlePayment`, which conditionally claims the booking itself
 * (`status: "pending"`). If that hold already lapsed (and
 * `expireStaleBookingHolds` released the slots), the booking claim finds
 * nothing and the customer is credited instead of confirmed; if the hold is
 * still valid, the booking is confirmed. Keeping `expired` out of this list
 * would refuse the payment claim before settlePayment ever reaches that
 * decision, stranding money that was actually paid — the exact failure class
 * this whole design exists to prevent.
 *
 * `confirmed` and `failed` are absent from both, which is what turns the
 * conditional update in `settlePayment` into a claim rather than an overwrite.
 */
export function claimableStatesFor(purpose: string): string[] {
  return purpose === "topup" || purpose === "booking" || purpose === "modification"
    ? ["pending", "expired"]
    : ["pending"];
}

/**
 * Whether PayWay's reported total matches what we asked for, to the cent.
 *
 * An absent total is treated as disagreement, never as a match — "we don't
 * know what was paid" must not credit anyone.
 */
export function amountsAgree(reported: number | undefined, expected: number): boolean {
  if (reported == null || Number.isNaN(reported)) return false;
  return Math.round(reported * 100) === Math.round(expected * 100);
}

/**
 * Opens an ABA checkout for a credit package.
 *
 * The Payment row is written before PayWay is called, so a transaction that
 * exists at ABA always has a local row the push-back can find. If PayWay then
 * fails, the row is marked failed only on positive evidence ABA rejected the
 * request — every other failure (unreachable, ambiguous, timed out) leaves it
 * pending to expire and remain settleable. A reference we handed out is never
 * silently reused, and never silently stranded either.
 */
export async function createTopupPayment(input: TopupInput, customerId: bigint) {
  const creditPackage = await prisma.creditPackage.findFirst({
    where: { id: BigInt(input.creditPackageId), isActive: true, deletedAt: null },
  });
  if (!creditPackage) throw new PaymentError("Credit package not found", 404);

  const khqr = await prisma.paymentMethod.findUnique({ where: { code: "khqr" } });
  if (!khqr) {
    // "not configured" is an internal fact, not something a customer can act
    // on — log it for operators and hand the customer a generic message.
    console.error("[payway] KHQR payment method is not configured", {
      customerId: customerId.toString(),
    });
    throw new PaymentError("This payment method is currently unavailable. Please try again later.", 500);
  }

  const amount = Number(creditPackage.price);
  const credits = Number(creditPackage.credits);
  const tranId = generateTranId();
  const expiresAt = new Date(Date.now() + TOPUP_LIFETIME_MINUTES * 60_000);

  const payment = await prisma.payment.create({
    data: {
      customerId,
      bookingId: null,
      paymentMethodId: khqr.id,
      creditPackageId: creditPackage.id,
      // Snapshotted, never re-read at settlement: CreditPackage is
      // admin-editable, and money in flight is priced when it is agreed.
      creditsGranted: credits,
      purpose: "topup",
      courtTotal: 0,
      amount,
      abaPaymentMethod: input.paymentOption,
      tranId,
      expiresAt,
      status: "pending",
    },
  });

  const appUrl = process.env.ABA_PAYWAY_CONTINUE_SUCCESS_URL ?? "";

  try {
    // Back to Home. On Telegram Desktop/Web ABA's popup navigates the Mini
    // App itself to these URLs, and TopUpConfirming — the one thing that
    // resumes an unsettled top-up — mounts on Home (via BalanceCard, moved
    // off My Bookings 2026-10-07). Any other page would land the customer
    // with a paid top-up and nothing on screen acknowledging it.
    const returnUrl = `${appUrl.replace(/\/+$/, "")}/?tranId=${tranId}`;
    const result = await createTransaction({
      tranId,
      amount,
      paymentOption: input.paymentOption,
      continueSuccessUrl: returnUrl,
      cancelUrl: `${returnUrl}&cancelled=1`,
      lifetimeMinutes: TOPUP_LIFETIME_MINUTES,
    });

    // Persist what ABA handed back before handing anything back ourselves.
    // app/pay/open is reached from an ordinary browser — no Telegram session,
    // no Mini App state — so a tran_id lookup is the only way it can find
    // either of these. A failure to store them must not fail the checkout:
    // the transaction exists at ABA either way and the QR still works; the
    // bridge simply has nothing to send the customer to.
    const handoff = {
      ...(result.abapayDeeplink ? { abaDeeplink: result.abapayDeeplink } : {}),
      ...(result.checkoutQrUrl ? { abaCheckoutUrl: result.checkoutQrUrl } : {}),
    };
    if (Object.keys(handoff).length > 0) {
      await prisma.payment
        .update({ where: { id: payment.id }, data: handoff })
        .catch((e) => {
          console.error("[payway] could not store the ABA hand-off URLs", { tranId, error: e });
        });
    }

    return {
      tranId,
      amount,
      credits,
      expiresAt,
      qrString: result.qrString,
      checkoutQrUrl: result.checkoutQrUrl,
      abapayDeeplink: result.abapayDeeplink,
    };
  } catch (e) {
    // Default to the safe resting state, and only move to the terminal one on
    // proof. `failed` is outside `claimableStatesFor("topup")`, so marking it
    // on anything less than certainty strands real money forever the moment
    // we're wrong. A dropped fetch, a non-JSON gateway page (PayWay answers a
    // timeout with an HTML error page, not JSON — postForm in payway.ts hits
    // this in production), any 5xx, anything ambiguous: ABA may have created
    // the transaction regardless of what we saw, so the row stays `pending`.
    // It expires into `expired` in TOPUP_LIFETIME_MINUTES, which — unlike
    // `failed` — IS claimable for a top-up, so a later push-back or poll can
    // still settle it either way.
    //
    // `failed` is reserved for the one case that's actually definitive: a
    // parsed JSON response carrying ABA's own non-OK status code. That's the
    // only branch `PaywayError.definitive` is true for (see payway.ts).
    const isDefinitiveRejection = e instanceof PaywayError && e.definitive;
    if (isDefinitiveRejection) {
      // updateMany, not update: every other status transition in this file is
      // a conditional claim (`where` includes the status it expects to find),
      // and this is the file's one unconditional terminal write. Nothing
      // exploits that today — this branch only runs when createTransaction
      // itself threw, before the customer ever saw a QR or deeplink to pay
      // against — but matching the invariant here means phase 2's booking
      // path (which copies this file's shape) doesn't inherit the gap.
      await prisma.payment.updateMany({
        where: { id: payment.id, status: "pending" },
        data: { status: "failed" },
      });
    }
    // PaymentError.message is shown to the customer verbatim by the route
    // handler, so it must never carry `e.message` here: PaywayError's message
    // can name missing env vars (paywayConfig's "ABA PayWay is not
    // configured: missing ABA_PAYWAY_API_KEY, ..."), upstream endpoint paths,
    // or raw HTTP statuses — none of that is safe to hand a customer. Log the
    // real cause with the tranId for operators; the caller only ever sees a
    // fixed, generic, actionable string. Resist the temptation to forward the
    // real message "just for debugging" — that's exactly how it leaks.
    console.error("[payway] createTopupPayment failed", {
      tranId,
      error: e instanceof Error ? e.message : e,
    });
    throw new PaymentError("Could not reach the payment gateway. Please try again.", 502);
  }
}

/** How long a booking's ABA checkout stays payable. Currently equal to
 *  `BOOKING_HOLD_MINUTES` (lib/core/bookings.ts) rather than shorter than it,
 *  so the checkout and the court hold close together and there is no
 *  settlement slack — see that constant's note for what a late payment does
 *  instead. */
export const BOOKING_PAYMENT_LIFETIME_MINUTES = 3;

export const bookingPaymentInputSchema = z.object({
  paymentOption: z.enum(["abapay_khqr", "abapay_khqr_deeplink"]),
});

export type BookingPaymentInput = z.infer<typeof bookingPaymentInputSchema> & {
  /** What to charge the bank — `bankDue`, not the booking total. A split
   *  booking pays the rest from credit, and charging the total here would
   *  take that part twice. */
  amount: number;
};

type BookingForPayment = {
  id: bigint;
  subTotal: Prisma.Decimal | number;
  discountTotal: Prisma.Decimal | number;
  total: Prisma.Decimal | number;
};

/**
 * Opens an ABA checkout for a booking that is already holding its court
 * (see the `holdForPayment` option on `createWalkInBooking`,
 * lib/core/bookings.ts).
 *
 * Mirrors `createTopupPayment`'s shape exactly, for the same reason: the
 * Payment row is written before PayWay is called — a push-back can arrive
 * before `createTransaction` returns — and only a definitive PayWay
 * rejection marks the row `failed`; everything ambiguous leaves it `pending`
 * to expire (and, per `claimableStatesFor`, stay settleable even after it
 * does). `creditsGranted` stays null — a booking payment's amount is
 * `Payment.amount`, not a credit grant.
 */
export async function createBookingPayment(
  booking: BookingForPayment,
  input: BookingPaymentInput,
  customerId: bigint,
) {
  const khqr = await prisma.paymentMethod.findUnique({ where: { code: "khqr" } });
  if (!khqr) {
    console.error("[payway] KHQR payment method is not configured", {
      customerId: customerId.toString(),
    });
    throw new PaymentError("This payment method is currently unavailable. Please try again later.", 500);
  }

  const amount = input.amount;
  const tranId = generateTranId();
  const expiresAt = new Date(Date.now() + BOOKING_PAYMENT_LIFETIME_MINUTES * 60_000);

  const payment = await prisma.payment.create({
    data: {
      customerId,
      bookingId: booking.id,
      paymentMethodId: khqr.id,
      creditPackageId: null,
      // A booking payment grants no credits — what it pays for is the
      // booking itself, settled by confirming it (see settlePayment).
      creditsGranted: null,
      purpose: "booking",
      courtTotal: Number(booking.subTotal),
      discountTotal: Number(booking.discountTotal),
      amount,
      abaPaymentMethod: input.paymentOption,
      tranId,
      expiresAt,
      status: "pending",
    },
  });

  const appUrl = process.env.ABA_PAYWAY_CONTINUE_SUCCESS_URL ?? "";

  try {
    // Back to /book, not the app root. The Mini App navigates itself away to
    // ABA's checkout (book-client.tsx), so these URLs are the whole of the
    // return path — and only /book asks GET /api/customer/payments/open for
    // an unfinished payment. Landing on the root would drop the customer on
    // Home with a paid booking and nothing on screen acknowledging it.
    const returnUrl = `${appUrl.replace(/\/+$/, "")}/book?tranId=${tranId}`;
    const result = await createTransaction({
      tranId,
      amount,
      paymentOption: input.paymentOption,
      continueSuccessUrl: returnUrl,
      cancelUrl: `${returnUrl}&cancelled=1`,
      lifetimeMinutes: BOOKING_PAYMENT_LIFETIME_MINUTES,
    });

    // Persist what ABA handed back before handing anything back ourselves.
    // app/pay/open is reached from an ordinary browser — no Telegram session,
    // no Mini App state — so a tran_id lookup is the only way it can find
    // either of these. A failure to store them must not fail the checkout:
    // the transaction exists at ABA either way and the QR still works; the
    // bridge simply has nothing to send the customer to.
    const handoff = {
      ...(result.abapayDeeplink ? { abaDeeplink: result.abapayDeeplink } : {}),
      ...(result.checkoutQrUrl ? { abaCheckoutUrl: result.checkoutQrUrl } : {}),
    };
    if (Object.keys(handoff).length > 0) {
      await prisma.payment
        .update({ where: { id: payment.id }, data: handoff })
        .catch((e) => {
          console.error("[payway] could not store the ABA hand-off URLs", { tranId, error: e });
        });
    }

    return {
      tranId,
      amount,
      expiresAt,
      qrString: result.qrString,
      checkoutQrUrl: result.checkoutQrUrl,
      abapayDeeplink: result.abapayDeeplink,
    };
  } catch (e) {
    // Same failure classification as createTopupPayment — see the long
    // comment there for why only a `definitive` PaywayError may mark this
    // row `failed`.
    const isDefinitiveRejection = e instanceof PaywayError && e.definitive;
    if (isDefinitiveRejection) {
      await prisma.payment.updateMany({
        where: { id: payment.id, status: "pending" },
        data: { status: "failed" },
      });
    }
    console.error("[payway] createBookingPayment failed", {
      tranId,
      error: e instanceof Error ? e.message : e,
    });
    throw new PaymentError("Could not reach the payment gateway. Please try again.", 502);
  }
}

/**
 * Opens an ABA checkout for the part of a booking modification that credit
 * doesn't cover (2026-09-26). Mirrors createBookingPayment, with purpose
 * "modification": settlePayment applies the change once it is paid, or
 * credits the amount if the change can no longer be made. `record` writes the
 * pending modification against the new payment before ABA is called, so a
 * settled payment always finds the change it paid for.
 */
export async function createModificationPayment(input: {
  bookingId: bigint;
  customerId: bigint;
  courtTotal: number;
  discountTotal: number;
  amount: number;
  paymentOption: BookingPaymentInput["paymentOption"];
  record: (paymentId: bigint) => Promise<unknown>;
}) {
  const khqr = await prisma.paymentMethod.findUnique({ where: { code: "khqr" } });
  if (!khqr) {
    console.error("[payway] KHQR payment method is not configured", {
      customerId: input.customerId.toString(),
    });
    throw new PaymentError("This payment method is currently unavailable. Please try again later.", 500);
  }

  const { amount } = input;
  const tranId = generateTranId();
  const expiresAt = new Date(Date.now() + BOOKING_PAYMENT_LIFETIME_MINUTES * 60_000);

  const payment = await prisma.payment.create({
    data: {
      customerId: input.customerId,
      bookingId: input.bookingId,
      paymentMethodId: khqr.id,
      creditPackageId: null,
      creditsGranted: null,
      purpose: "modification",
      courtTotal: input.courtTotal,
      discountTotal: input.discountTotal,
      amount,
      abaPaymentMethod: input.paymentOption,
      tranId,
      expiresAt,
      status: "pending",
    },
  });

  try {
    await input.record(payment.id);
  } catch (e) {
    await prisma.payment.updateMany({
      where: { id: payment.id, status: "pending" },
      data: { status: "failed" },
    });
    throw e;
  }

  const appUrl = process.env.ABA_PAYWAY_CONTINUE_SUCCESS_URL ?? "";

  try {
    // Back to the Modify screen, which resumes polling this tranId and shows
    // whether the change was applied or credited.
    const returnUrl = `${appUrl.replace(/\/+$/, "")}/bookings/${input.bookingId}/modify?tranId=${tranId}`;
    const result = await createTransaction({
      tranId,
      amount,
      paymentOption: input.paymentOption,
      continueSuccessUrl: returnUrl,
      cancelUrl: `${returnUrl}&cancelled=1`,
      lifetimeMinutes: BOOKING_PAYMENT_LIFETIME_MINUTES,
    });

    const handoff = {
      ...(result.abapayDeeplink ? { abaDeeplink: result.abapayDeeplink } : {}),
      ...(result.checkoutQrUrl ? { abaCheckoutUrl: result.checkoutQrUrl } : {}),
    };
    if (Object.keys(handoff).length > 0) {
      await prisma.payment
        .update({ where: { id: payment.id }, data: handoff })
        .catch((e) => {
          console.error("[payway] could not store the ABA hand-off URLs", { tranId, error: e });
        });
    }

    return {
      tranId,
      amount,
      expiresAt,
      qrString: result.qrString,
      checkoutQrUrl: result.checkoutQrUrl,
      abapayDeeplink: result.abapayDeeplink,
    };
  } catch (e) {
    // Same failure classification as createBookingPayment.
    const isDefinitiveRejection = e instanceof PaywayError && e.definitive;
    if (isDefinitiveRejection) {
      await prisma.payment.updateMany({
        where: { id: payment.id, status: "pending" },
        data: { status: "failed" },
      });
    }
    console.error("[payway] createModificationPayment failed", {
      tranId,
      error: e instanceof Error ? e.message : e,
    });
    throw new PaymentError("Could not reach the payment gateway. Please try again.", 502);
  }
}

export type SettleReason =
  | "settled" | "not-found" | "already-settled"
  | "amount-mismatch" | "not-approved";

/**
 * Which outcome a settled payment actually resolved to — the discriminator a
 * caller needs because `Payment.status` alone can't tell two very different
 * outcomes apart: a booking-purpose payment lands on `confirmed` whether its
 * nested booking claim won (the court is theirs) or lost (the hold lapsed and
 * they were credited instead, holding no court at all). Showing the wrong one
 * puts a customer at a court someone else has.
 *
 * `null` means "not settled" (or not applicable — an early exit before either
 * branch runs).
 */
export type SettledAs = "booking" | "credit" | "topup" | "modification" | null;

/**
 * The exact `CreditHistoryLog.action` each credited-instead-of-booked branch
 * writes. Named constants, not inline strings, because they are written in one
 * place and read back in another (`resolveSettledAs`) to recover WHICH branch
 * ran — a reword on one side alone would silently start telling customers the
 * wrong story about their own money.
 */
export const CREDITED_ACTION_HOLD_EXPIRED = "Booking payment credited — hold expired";
export const CREDITED_ACTION_BALANCE_SPENT =
  "Booking payment credited — credit balance spent elsewhere";
export const CREDITED_ACTION_MODIFICATION = "Booking change payment credited — change unavailable";

/**
 * WHY a booking payment ended up as credit rather than as a court. A second
 * axis to `settledAs`, deliberately not folded into it: `settledAs` answers
 * "does the customer hold a court?", which decides which screen they see, and
 * both reasons below answer that the same way. This answers "why?", which
 * decides only the words on that screen.
 *
 *  - `hold-expired`: the hold on the court genuinely lapsed before the bank
 *    approved the payment. The court was released; the money paid came back as
 *    credit.
 *  - `balance-spent`: the hold had NOT lapsed. Another split booking settled
 *    first and spent the balance this one had promised, so the booking was
 *    released rather than handing over a court for less than it cost. Crucially
 *    the customer's credits were never taken — telling them a hold expired here
 *    is untrue, and it hides the good news that their balance is intact.
 *  - `null`: not credited at all, or credited by a path whose action string
 *    this module does not recognise. Never guess a cause: the screen falls back
 *    to copy that asserts none.
 */
export type CreditedReason = "hold-expired" | "balance-spent" | "change-unavailable" | null;

/** Maps a credit-ledger row's action back to the branch that wrote it.
 *  Anything unrecognised is `null` — an unknown cause, not a guessed one. */
function creditedReasonForAction(action: string | null | undefined): CreditedReason {
  if (action === CREDITED_ACTION_HOLD_EXPIRED) return "hold-expired";
  if (action === CREDITED_ACTION_BALANCE_SPENT) return "balance-spent";
  return null;
}

/**
 * Resolves `settledAs` for a payment this call did NOT just settle — either
 * it was already `confirmed` before `settlePayment` ever ran (the top-of-
 * function claimable check), or this call's own claim lost the race to
 * another caller settling it in between. Either way the actual branch that
 * ran isn't something this call observed directly, so it's read back off the
 * one durable side effect the "credit" branch leaves behind: a
 * `credit_history_logs` row carrying this payment's id
 * (`topUpCustomerCreditTx(..., { paymentId: payment.id })` below). No such
 * row can exist for a "booking" outcome — that branch never touches the
 * ledger at all (ARCHITECTURE.md line 102) — so its presence is a clean,
 * immutable signal rather than a guess inferred from mutable state (a
 * booking's `status` can change again later, e.g. an unrelated admin
 * cancellation, which would misreport this if used instead).
 */
async function resolveSettledAs(
  db: Prisma.TransactionClient | typeof prisma,
  payment: { id: bigint; purpose: string; status: string },
): Promise<{ settledAs: SettledAs; creditedReason: CreditedReason }> {
  if (payment.status !== "confirmed") return { settledAs: null, creditedReason: null };
  if (payment.purpose === "topup") return { settledAs: "topup", creditedReason: null };
  if (payment.purpose === "modification") {
    const mod = await db.bookingModification.findUnique({ where: { paymentId: payment.id } });
    return mod && isDoneModification(mod.status)
      ? { settledAs: "modification", creditedReason: null }
      : { settledAs: "credit", creditedReason: "change-unavailable" };
  }
  if (payment.purpose !== "booking") return { settledAs: null, creditedReason: null };
  const creditedEntry = await db.creditHistoryLog.findFirst({ where: { paymentId: payment.id } });
  // That same row is also the only durable record of WHICH credit branch ran
  // — the two write distinct `action` strings — so the reason is read back off
  // it here rather than assumed to be the commoner of the two.
  return creditedEntry
    ? { settledAs: "credit", creditedReason: creditedReasonForAction(creditedEntry.action) }
    : { settledAs: "booking", creditedReason: null };
}

/**
 * The only function that moves money for an ABA payment.
 *
 * Called by BOTH the push-back webhook and the customer's poll, which can
 * arrive at the same instant. Two properties make that safe:
 *
 *  1. It never trusts its caller. The tranId is the only input; the status,
 *     amount and approval code always come from an outbound call to ABA. A
 *     forged webhook therefore cannot credit anyone — ABA has to say approved.
 *
 *  2. The state transition is claimed, not checked-then-written. A read of
 *     `status === "pending"` followed by an update is a TOCTOU race that
 *     double-credits under exactly the conditions this design creates; the
 *     conditional updateMany below lets the database pick one winner, the same
 *     pattern debitCustomerCreditTx already uses for the balance guard.
 */
export async function settlePayment(tranId: string) {
  const payment = await prisma.payment.findUnique({ where: { tranId } });
  if (!payment)
    return {
      settled: false,
      reason: "not-found" as SettleReason,
      status: "unknown",
      settledAs: null as SettledAs,
      creditedReason: null as CreditedReason,
    };

  const claimable = claimableStatesFor(payment.purpose);
  if (!claimable.includes(payment.status)) {
    return {
      settled: false,
      reason: "already-settled" as SettleReason,
      status: payment.status,
      ...(await resolveSettledAs(prisma, payment)),
    };
  }

  const check = await checkTransaction(tranId);
  const mapped = mapStatusCode(check.paymentStatusCode);

  if (!mapped.isApproved) {
    // Declined and cancelled are final; pending and created are not, and must
    // stay claimable so a later poll can still settle them.
    if (mapped.status === "declined" || mapped.status === "cancelled") {
      await prisma.payment.updateMany({
        where: { id: payment.id, status: { in: claimable } },
        data: { status: "failed", abaStatusCode: check.paymentStatusCode },
      });
    }
    return {
      settled: false,
      reason: "not-approved" as SettleReason,
      status: mapped.status,
      settledAs: null as SettledAs,
      creditedReason: null as CreditedReason,
    };
  }

  if (!amountsAgree(check.total, Number(payment.amount))) {
    // Never credit an amount we didn't ask for. The row is left unclaimed for
    // staff to reconcile against ABA by hand.
    console.error("[payway] amount mismatch — refusing to settle", {
      tranId,
      expected: Number(payment.amount),
      reported: check.total,
    });
    return {
      settled: false,
      reason: "amount-mismatch" as SettleReason,
      status: payment.status,
      settledAs: null as SettledAs,
      creditedReason: null as CreditedReason,
    };
  }

  // The credits a top-up grants are decided once, at checkout time, and must
  // exist before we ever claim the row — crediting `Number(null)` silently
  // resolves to 0, which would confirm the payment while writing a 0-credit
  // ledger entry and no error. Fail loudly instead.
  let creditsGranted: number | null = null;
  if (payment.purpose === "topup") {
    creditsGranted = payment.creditsGranted == null ? null : Number(payment.creditsGranted);
    if (creditsGranted == null || Number.isNaN(creditsGranted) || creditsGranted <= 0) {
      // Internal phrasing stays server-side; the poll route now forwards
      // every PaymentError.message to the client, so this must be
      // customer-safe by construction like every other throw site. This
      // fires only on a data-integrity problem the customer cannot fix by
      // retrying, hence "contact support" rather than "try again".
      console.error("[payway] top-up settlement missing a positive creditsGranted snapshot", {
        tranId,
        creditsGranted: payment.creditsGranted,
      });
      throw new PaymentError("We couldn't complete this top-up. Please contact support.", 500);
    }
  }

  // An audit field must never gate the money path: if PayWay's detail call
  // fails (transport error, non-JSON gateway page) or simply reports nothing,
  // settlement proceeds on ABA's approval alone. `null` is also never handed
  // to Prisma's Json column below — the generated type doesn't accept a plain
  // JS `null`, only `Prisma.InputJsonValue` or `Prisma.JsonNull`, so the key
  // is omitted entirely rather than written as a literal null.
  let detail: unknown = null;
  try {
    detail = await getTransactionDetail(tranId);
  } catch (e) {
    // Signal, not silence: a persistently-failing transaction-detail endpoint
    // would otherwise strand every settlement's audit payload with nobody
    // ever finding out. Does not affect control flow — settlement proceeds
    // on ABA's approval alone either way.
    console.error("[payway] could not fetch transaction detail — settling without it", {
      tranId,
      error: e instanceof Error ? e.message : e,
    });
    detail = null;
  }
  const attributesField =
    detail == null ? {} : { attributes: detail as Prisma.InputJsonValue };

  const claim = (tx: Prisma.TransactionClient) =>
    tx.payment.updateMany({
      where: { id: payment.id, status: { in: claimable } },
      data: {
        status: "confirmed",
        abaApv: check.apv,
        abaStatusCode: check.paymentStatusCode,
        ...attributesField,
      },
    });

  // The loser of a webhook/poll race lands here, having written nothing.
  // What actually holds the row now can be anything — another caller's
  // confirm, a decline that landed in between, whatever — so it's re-read
  // rather than assumed, and reported instead of a hardcoded "confirmed".
  const lostClaim = async (tx: Prisma.TransactionClient) => {
    const current = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    return {
      settled: false,
      reason: "already-settled" as SettleReason,
      status: current.status,
      ...(await resolveSettledAs(tx, current)),
    };
  };

  // A booking change that can no longer be made (slot taken, booking
  // cancelled or changed meanwhile, 2 h window passed): the booking is left
  // as it was and what the customer paid ABA becomes credit — the same
  // refund-as-credit rule as a lapsed booking hold.
  const creditModification = async (tx: Prisma.TransactionClient, why: string) => {
    await tx.bookingModification.updateMany({
      where: { paymentId: payment.id, status: "pending" },
      data: { status: "credited", reason: why },
    });
    await topUpCustomerCreditTx(tx, payment.customerId, Number(payment.amount), {
      action: CREDITED_ACTION_MODIFICATION,
      paymentId: payment.id,
    });
    return {
      settled: true,
      reason: "settled" as SettleReason,
      status: "confirmed",
      settledAs: "credit" as SettledAs,
      creditedReason: "change-unavailable" as CreditedReason,
    };
  };

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      const claimed = await claim(tx);
      if (claimed.count === 0) return lostClaim(tx);

      if (payment.purpose === "modification") {
        const mod = await tx.bookingModification.findUnique({ where: { paymentId: payment.id } });
        if (!mod || mod.status !== "pending") {
          return creditModification(tx, "This change was no longer waiting for payment.");
        }
        const applied = await applyModificationTx(tx, mod, { now: new Date() });
        if (!applied.ok) return creditModification(tx, applied.reason);
        return {
          settled: true,
          reason: "settled" as SettleReason,
          status: "confirmed",
          settledAs: "modification" as SettledAs,
          creditedReason: null as CreditedReason,
        };
      }

      if (payment.purpose === "topup") {
        await topUpCustomerCreditTx(tx, payment.customerId, creditsGranted as number, {
          action: "Top-up via ABA",
          paymentId: payment.id,
        });
        return {
          settled: true,
          reason: "settled" as SettleReason,
          status: "confirmed",
          settledAs: "topup" as SettledAs,
          creditedReason: null as CreditedReason,
        };
      }

      if (payment.purpose === "booking") {
        // Claimed, not checked-then-written, for the same TOCTOU reason as the
        // payment claim above: a read of booking.status === "pending" followed
        // by a write would race expireStaleBookingHolds. The claim's own
        // result decides the branch — and, per C2, is also what settledAs is
        // set from directly here, never inferred from state re-read later.
        const claimedBooking = payment.bookingId
          ? await tx.booking.updateMany({
              where: { id: payment.bookingId, status: "pending" },
              data: { status: "paid" },
            })
          : { count: 0 };

        if (claimedBooking.count > 0) {
          // The hold was still valid. A plain ABA payment creates a payments
          // row and does not touch the credit ledger (ARCHITECTURE.md line
          // 102) — that booking has no pending allocations below and this
          // whole block is a no-op for it. A SPLIT booking (Task 4) has one
          // more half to settle: the credit it promised at creation but never
          // spent.
          const allocations = await tx.bookingPaymentAllocation.findMany({
            where: { bookingId: payment.bookingId!, status: "pending" },
            include: { paymentMethod: true },
          });
          const creditAllocation = allocations.find((a) => a.paymentMethod.code === "credits");

          if (creditAllocation) {
            try {
              await debitCustomerCreditTx(tx, payment.customerId, Number(creditAllocation.amount), {
                // Same wording as a booking paid wholly with credit (2026-10-01) —
                // "credit portion" read as jargon in the ledger and reports.
                action: "Booking payment",
                bookingId: payment.bookingId!,
              });
            } catch (err) {
              // Only the balance guard losing is a business outcome we want to
              // absorb here. Anything else — findUniqueOrThrow hitting a
              // Prisma P2025, the ledger insert failing validation, etc. — is
              // a real failure that happens AFTER the balance's decrement has
              // already applied within this still-open transaction, and does
              // NOT poison the transaction by itself. Swallowing it here would
              // let the transaction commit with the balance already
              // decremented, no ledger row for that decrement, and this
              // catch's own credit-back on top — silent ledger drift on the
              // money path. So only `InsufficientCreditError` (matched by
              // type, never by message string — a reword of the text must not
              // silently reopen this) is absorbed; everything else is
              // rethrown so the transaction rolls back and the payment stays
              // claimable for the next poll.
              if (!(err instanceof InsufficientCreditError)) throw err;

              // The balance is gone — spent by another split booking that
              // settled first. Confirming would hand the customer a court for
              // less than it cost, so the claim above is undone instead and
              // the bank money becomes credit. Letting this propagate would
              // roll back the whole transaction — including the payment claim
              // at the top of it — leaving the payment claimable forever,
              // which is worse than either outcome.
              //
              // The claim above was deliberately conditional
              // (`where: { status: "pending" }`) to dodge a TOCTOU race with
              // expireStaleBookingHolds reading stale state before writing.
              // That race isn't a risk here: we already hold this exact row's
              // lock from that very update, inside this same still-open
              // transaction, so nothing else can have touched it since. The
              // `status: "confirmed"` guard below is kept anyway, purely as a
              // self-check that this can only ever undo the write just made —
              // never an unconditional overwrite of whatever happens to be
              // sitting at this id.
              //
              // Back to `pending`, then released here and now exactly as a
              // lapsed hold is — `failed`, its slots deleted, its coupon use
              // handed back (expireBookingHoldTx). It used to be left for the
              // next sweep with `hold_expires_at` set to now; releasing it in
              // this transaction frees the court sooner and needs no column.
              await tx.booking.updateMany({
                where: { id: payment.bookingId!, status: "paid" },
                data: { status: "pending" },
              });
              await expireBookingHoldTx(tx, payment.bookingId!);
              await topUpCustomerCreditTx(tx, payment.customerId, Number(payment.amount), {
                action: CREDITED_ACTION_BALANCE_SPENT,
                paymentId: payment.id,
              });
              return {
                settled: true,
                reason: "settled" as SettleReason,
                status: "confirmed",
                settledAs: "credit" as SettledAs,
                // NOT "hold-expired": the hold was still valid right up to this
                // line — this branch is what released it. And the customer's
                // credits were never taken, which the screen says out loud.
                creditedReason: "balance-spent" as CreditedReason,
              };
            }

            await tx.bookingPaymentAllocation.updateMany({
              where: { bookingId: payment.bookingId!, status: "pending" },
              data: { status: "confirmed" },
            });
          }

          return {
            settled: true,
            reason: "settled" as SettleReason,
            status: "confirmed",
            settledAs: "booking" as SettledAs,
            creditedReason: null as CreditedReason,
          };
        }

        // The hold lapsed (or the booking was cancelled/never existed) and
        // the court is gone by the time ABA approved this payment. This
        // venue always refunds as credit, never back to the original
        // method, so no ABA refund API is ever needed — the booking is left
        // as it is and the customer is credited for what they paid.
        await topUpCustomerCreditTx(tx, payment.customerId, Number(payment.amount), {
          action: CREDITED_ACTION_HOLD_EXPIRED,
          paymentId: payment.id,
        });
        return {
          settled: true,
          reason: "settled" as SettleReason,
          status: "confirmed",
          settledAs: "credit" as SettledAs,
          creditedReason: "hold-expired" as CreditedReason,
        };
      }

      return {
        settled: true,
        reason: "settled" as SettleReason,
        status: "confirmed",
        settledAs: null as SettledAs,
        creditedReason: null as CreditedReason,
      };
    });
  } catch (e) {
    // Applying a change can fail at the write itself — the new slot taken
    // between the check and the insert (unique index, P2002), or the credit
    // part spent by another payment. Either aborts the whole transaction,
    // payment claim included, so the credit fallback runs in a fresh one.
    const changeUnavailable =
      payment.purpose === "modification" &&
      (e instanceof InsufficientCreditError ||
        (typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002"));
    if (!changeUnavailable) throw e;
    result = await prisma.$transaction(async (tx) => {
      const claimed = await claim(tx);
      if (claimed.count === 0) return lostClaim(tx);
      return creditModification(
        tx,
        e instanceof InsufficientCreditError
          ? "The credit for this change was spent elsewhere."
          : "That time isn't available any more.",
      );
    });
  }

  // The Telegram confirmation, after the commit and only from the call that
  // won the claim and confirmed a booking (`settled`) — the poll and the ABA
  // push-back both land here, and the loser reports settledAs "booking" too.
  // notifyBookingConfirmed never throws, so the settlement result is
  // unaffected by Telegram.
  if (result.settled && result.settledAs === "booking" && payment.bookingId) {
    await notifyBookingConfirmed(payment.bookingId);
  }
  if (result.settled && result.settledAs === "modification") {
    await notifyBookingModified({ paymentId: payment.id });
  }
  // TOP-UP SUCCESSFUL (2026-09-29) — same rule: only the call that won the
  // claim, so the poll and the push-back never both send it.
  if (result.settled && result.settledAs === "topup") {
    await notifyTopUpSucceeded(payment.id);
  }
  // PAYMENT ADDED AS CREDIT (2026-10-12) — a booking or change payment that
  // settled as credit instead of a court. The Mini App no longer shows a
  // "Couldn't confirm" screen promising this, so the message is how the
  // customer learns their late payment landed. Same winner-only rule.
  if (result.settled && result.settledAs === "credit") {
    await notifyPaymentCredited(payment.id, result.creditedReason);
  }
  return result;
}

/** Scoped by customer so a poll can never read someone else's payment. */
export function getPaymentForCustomer(tranId: string, customerId: bigint) {
  return prisma.payment.findFirst({ where: { tranId, customerId } });
}

/**
 * The customer's own resume hook: "do I have a top-up still waiting to
 * settle?" Backs `GET /api/customer/payments/open`, which the Mini App calls
 * on mount so a `tranId` surviving only in `topup-sheet.tsx`'s component
 * state isn't the sole record of a payment in flight — the ABA app deeplink
 * navigates away from the Mini App, and that state is gone the moment
 * Telegram reclaims or reloads it.
 *
 * `pending` and `expired` are both open for a top-up (see
 * `claimableStatesFor`) — an `expired` row is exactly the one a customer who
 * paid just before the hold sweep needs resumed, not discarded. `failed`
 * and `confirmed` are terminal and excluded. Scoped by customerId like
 * `getPaymentForCustomer`, so this can never surface another customer's
 * payment.
 */
export function listOpenTopupForCustomer(customerId: bigint) {
  return prisma.payment.findFirst({
    where: {
      customerId,
      purpose: "topup",
      status: { in: ["pending", "expired"] },
      // On `expiresAt`, not status: a lapsed row can still read `pending`
      // until the next expiry sweep.
      expiresAt: { gte: new Date(Date.now() - RESUMABLE_TOPUP_GRACE_MS) },
    },
    orderBy: { createdAt: "desc" },
  });
}

/** Moves lapsed pending rows to expired. Called opportunistically on poll —
 *  a scheduled job is a later change, only if volume ever warrants it. */
export function expireStalePayments() {
  return prisma.payment.updateMany({
    where: { status: "pending", expiresAt: { lt: new Date() } },
    data: { status: "expired" },
  });
}

/** C3: how far back the resume lookup below still offers a booking payment
 *  to the customer. Bounding this is purely a UI concern — a stuck payment
 *  (e.g. `createBookingPayment` wrote the Payment row and then
 *  `createTransaction` hit a gateway blip, so the row exists here and not at
 *  ABA) used to hijack every `/book` visit into the confirming screen
 *  forever, since that screen had no exit and the resume effect ran
 *  unconditionally on mount. Past this window the customer is simply never
 *  offered it again and can book normally; the row itself is untouched here
 *  — still `pending`/`expired`, still claimable (`claimableStatesFor`), still
 *  settleable by the push-back webhook or by staff. This is about not
 *  holding someone hostage in the UI, not about abandoning the money. */
export const RESUMABLE_BOOKING_PAYMENT_MAX_AGE_MINUTES = 30;

/**
 * The customer's own resume hook for a booking's ABA checkout — the booking
 * counterpart of `listOpenTopupForCustomer`.
 *
 * Only a payment that is still genuinely payable is offered: `pending` AND
 * inside its own `expiresAt`. Both halves are needed — `expireStalePayments`
 * runs opportunistically, so a row can be past its expiry while still reading
 * `pending`, and those freshly-lapsed ones are precisely the rows this would
 * otherwise surface.
 *
 * This used to include `expired` as well, on the reasoning that such a row is
 * exactly what a customer who paid just before the sweep needs resumed. That
 * reasoning still holds for CLAIMING the payment — and nothing here changes
 * it: `claimableStatesFor` still lists `expired`, the push-back webhook still
 * settles a late payment, and the customer still receives it as credit. What
 * it does not justify is the OFFER. The prompt invites the customer to go and
 * pay, and once the lifetime has run out there is nothing to pay into: PayWay
 * has closed the checkout, and `expireStaleBookingHolds` has already expired
 * the booking and deleted its `BookingSlot` rows, so the court is gone. The
 * tap leads to a confirming screen that waits out its grace window and
 * resolves to "couldn't confirm" — a minute spent to arrive nowhere.
 *
 * Scoped by customerId so this can never surface another customer's payment,
 * and bounded to the last `RESUMABLE_BOOKING_PAYMENT_MAX_AGE_MINUTES` (C3) so
 * a stuck payment can never be offered — and re-offered, and re-offered —
 * forever. Like that bound, this is about what the UI is willing to surface,
 * never about abandoning the money.
 */
export function listOpenBookingPaymentForCustomer(customerId: bigint) {
  return prisma.payment.findFirst({
    where: {
      customerId,
      purpose: "booking",
      status: "pending",
      expiresAt: { gt: new Date() },
      createdAt: { gte: new Date(Date.now() - RESUMABLE_BOOKING_PAYMENT_MAX_AGE_MINUTES * 60_000) },
    },
    orderBy: { createdAt: "desc" },
    include: { booking: { select: { id: true, no: true } } },
  });
}

/**
 * The modify screen's resume hook (2026-09-29): the customer's open ABA
 * checkout for a booking change, the `purpose: "modification"` counterpart of
 * `listOpenBookingPaymentForCustomer` — same payable-only and age rules, for
 * the same reasons. Without it a customer who left the confirming screen
 * could neither get back to the checkout nor start another change: a request
 * whose payment is still open blocks a new one (`prepareModification`).
 */
export function listOpenModificationPaymentForCustomer(customerId: bigint) {
  return prisma.payment.findFirst({
    where: {
      customerId,
      purpose: "modification",
      status: "pending",
      expiresAt: { gt: new Date() },
      createdAt: { gte: new Date(Date.now() - RESUMABLE_BOOKING_PAYMENT_MAX_AGE_MINUTES * 60_000) },
    },
    orderBy: { createdAt: "desc" },
    include: { booking: { select: { id: true, no: true } } },
  });
}

/**
 * Sweeps lapsed booking holds: still `pending` more than
 * BOOKING_HOLD_MINUTES after it was created means the customer never
 * finished paying (or paid too late) and the court should be released.
 * `pending` only ever means an ABA hold (staff pay-later is `unpaid`), so
 * age alone picks them out — it replaced the `hold_expires_at` column
 * (2026-10-13), which always held createdAt + the same minutes.
 *
 * CRITICAL MECHANICAL DETAIL: the `booking_slots_slot` unique index — the
 * only double-booking guarantee in this schema — lives on `BookingSlot` rows,
 * not on `Booking`. Marking a booking `failed` without deleting its
 * `BookingSlot` rows leaves that court blocked forever, so both happen
 * together.
 *
 * This sweep and `settlePayment`'s nested booking claim must never both win
 * the same booking — one confirms it, the other expires it, and only one may
 * happen. Each candidate is claimed with its own conditional `updateMany`
 * (`where: { status: "pending" }`) inside its own transaction: the loser of
 * that race matches no row and — critically — does not delete slots, because
 * only the winner of the claim may have won them fairly.
 */
export async function expireStaleBookingHolds() {
  const candidates = await prisma.booking.findMany({
    where: {
      status: "pending",
      createdAt: { lt: new Date(Date.now() - BOOKING_HOLD_MINUTES * 60_000) },
    },
    select: { id: true },
  });

  for (const { id } of candidates) {
    await prisma.$transaction((tx) => expireBookingHoldTx(tx, id));
  }
}

/**
 * Releases one pending booking's hold: `failed`, its court hours freed, its
 * coupon use handed back. Returns false when the booking was no longer
 * pending (settlement won the race) and nothing was touched. Shared by the
 * sweep above and a customer leaving the checkout (`abandonCheckout`).
 *
 * The BOOKING is `failed` (2026-10-13; it used to be `expired`) — the payment
 * row keeps `expired`, which unlike `failed` stays claimable
 * (`claimableStatesFor`), so money that lands late is still credited.
 */
async function expireBookingHoldTx(
  tx: Prisma.TransactionClient,
  id: bigint,
): Promise<boolean> {
  const claimed = await tx.booking.updateMany({
    where: { id, status: "pending" },
    data: { status: "failed" },
  });
  if (claimed.count === 0) return false; // settlement won the race
  await tx.bookingSlot.deleteMany({ where: { bookingId: id } });

  // I1: hand the coupon use back, exactly as cancelBooking does for an
  // explicit cancellation (lib/core/bookings.ts) — otherwise a
  // usePerUser: 1 code applied to a booking that never got paid is
  // consumed forever, refused on every future attempt, for a booking the
  // customer never actually completed. Only active redemptions count
  // toward maxUse/usePerUser, so deactivating this one lets the code be
  // used again. Scoped to this booking and done in the same transaction
  // as the claim and slot deletion — the claim above is what decides
  // whether this sweep or settlePayment won the race, and only the
  // winner may touch anything else about the booking, coupon use
  // included.
  await tx.couponRedemption.updateMany({
    where: { bookingId: id },
    data: { isActive: false },
  });
  return true;
}

/**
 * The customer backed out of a checkout (2026-10-06) — the ABA popup's ✕ on
 * a booking, a booking change (2026-10-19) or a top-up, or the ✕ on a
 * top-up's confirming overlay. They're not paying it, so it ends now instead
 * of at its expiry: a booking's court is released so they can book again, a
 * change's open payment stops blocking another change (the booking itself
 * was never touched — a change applies only once paid), and either way the
 * wait stops coming back.
 *
 * ABA is asked once first — a customer can pay and close before the
 * push-back lands, and that is a payment, not an abandon. If ABA can't be
 * reached it ends anyway: the row is marked `expired`, which stays
 * claimable (`claimableStatesFor`), so money that does arrive later is still
 * settled — a booking's as credit (the lapsed-hold path), a top-up's as the
 * credits it bought. `expired` keeps a booking out of the "Payment in
 * progress" offer; a top-up's resume lookup reads `expiresAt` instead, so
 * that is pulled back past its grace window too.
 */
export async function abandonCheckout(tranId: string, customerId: bigint) {
  const payment = await prisma.payment.findUnique({ where: { tranId } });
  if (
    !payment ||
    payment.customerId !== customerId ||
    (payment.purpose !== "booking" &&
      payment.purpose !== "topup" &&
      payment.purpose !== "modification")
  ) {
    throw new PaymentError("Payment not found.", 404);
  }

  if (claimableStatesFor(payment.purpose).includes(payment.status)) {
    try {
      const settled = await settlePayment(tranId);
      if (settled.settled) {
        return {
          outcome: "paid" as const,
          settledAs: settled.settledAs,
          creditedReason: settled.creditedReason,
        };
      }
    } catch (e) {
      console.error("[payway] abandon check failed — ending it anyway", {
        tranId,
        error: e instanceof Error ? e.message : e,
      });
    }
  }

  const ended = await prisma.$transaction(async (tx) => {
    const marked = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: claimableStatesFor(payment.purpose) } },
      data: {
        status: "expired",
        ...(payment.purpose === "topup"
          ? { expiresAt: new Date(Date.now() - RESUMABLE_TOPUP_GRACE_MS - 1000) }
          : {}),
      },
    });
    if (payment.purpose === "booking") {
      return payment.bookingId != null
        ? expireBookingHoldTx(tx, payment.bookingId)
        : false;
    }
    return marked.count > 0;
  });
  return { outcome: ended ? ("released" as const) : ("unchanged" as const) };
}
