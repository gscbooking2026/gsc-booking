import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { topUpCustomerCreditTx } from "@/lib/core/customers";
import {
  checkTransaction,
  createTransaction,
  generateTranId,
  getTransactionDetail,
  mapStatusCode,
} from "@/lib/payments/payway";

/** How long a top-up checkout stays payable. No court is being held, so this
 *  is only about not leaving pending rows around forever. */
export const TOPUP_LIFETIME_MINUTES = 15;

/** Carries an HTTP status so route handlers can map it without re-deciding —
 *  the same shape `BookingError` uses in lib/core/bookings.ts. */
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
 * doesn't unmake that. An expired booking payment does not: its slots were
 * released on hold expiry and may already belong to someone else, so
 * confirming it would double-book a court.
 *
 * `confirmed` and `failed` are absent from both, which is what turns the
 * conditional update in `settlePayment` into a claim rather than an overwrite.
 */
export function claimableStatesFor(purpose: string): string[] {
  return purpose === "topup" ? ["pending", "expired"] : ["pending"];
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
 * fails, the row is marked failed rather than deleted — a reference we handed
 * out is never silently reused.
 */
export async function createTopupPayment(input: TopupInput, customerId: bigint) {
  const creditPackage = await prisma.creditPackage.findFirst({
    where: { id: BigInt(input.creditPackageId), isActive: true, deletedAt: null },
  });
  if (!creditPackage) throw new PaymentError("Credit package not found", 404);

  const khqr = await prisma.paymentMethod.findUnique({ where: { code: "khqr" } });
  if (!khqr) throw new PaymentError("KHQR payment method is not configured", 500);

  const amount = Number(creditPackage.price);
  const credits = Number(creditPackage.credits);
  const tranId = generateTranId("TP");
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
    const result = await createTransaction({
      tranId,
      amount,
      paymentOption: input.paymentOption,
      continueSuccessUrl: `${appUrl}?tranId=${tranId}`,
      cancelUrl: `${appUrl}?tranId=${tranId}&cancelled=1`,
      lifetimeMinutes: TOPUP_LIFETIME_MINUTES,
    });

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
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: "failed" },
    });
    throw new PaymentError(
      e instanceof Error ? e.message : "Could not open the ABA checkout",
      502,
    );
  }
}

export type SettleReason =
  | "settled" | "not-found" | "already-settled"
  | "amount-mismatch" | "not-approved";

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
  if (!payment) return { settled: false, reason: "not-found" as SettleReason, status: "unknown" };

  const claimable = claimableStatesFor(payment.purpose);
  if (!claimable.includes(payment.status)) {
    return { settled: false, reason: "already-settled" as SettleReason, status: payment.status };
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
    return { settled: false, reason: "not-approved" as SettleReason, status: mapped.status };
  }

  if (!amountsAgree(check.total, Number(payment.amount))) {
    // Never credit an amount we didn't ask for. The row is left unclaimed for
    // staff to reconcile against ABA by hand.
    console.error("[payway] amount mismatch — refusing to settle", {
      tranId,
      expected: Number(payment.amount),
      reported: check.total,
    });
    return { settled: false, reason: "amount-mismatch" as SettleReason, status: payment.status };
  }

  const detail = await getTransactionDetail(tranId);

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: claimable } },
      data: {
        status: "confirmed",
        abaApv: check.apv,
        abaStatusCode: check.paymentStatusCode,
        attributes: detail as never,
      },
    });

    // The loser of a webhook/poll race lands here, having written nothing.
    if (claimed.count === 0) {
      return { settled: false, reason: "already-settled" as SettleReason, status: "confirmed" };
    }

    if (payment.purpose === "topup") {
      await topUpCustomerCreditTx(tx, payment.customerId, Number(payment.creditsGranted), {
        action: "Top-up via ABA",
        paymentId: payment.id,
      });
    }

    return { settled: true, reason: "settled" as SettleReason, status: "confirmed" };
  });
}

/** Scoped by customer so a poll can never read someone else's payment. */
export function getPaymentForCustomer(tranId: string, customerId: bigint) {
  return prisma.payment.findFirst({ where: { tranId, customerId } });
}

/** Moves lapsed pending rows to expired. Called opportunistically on poll —
 *  a scheduled job is a later change, only if volume ever warrants it. */
export function expireStalePayments() {
  return prisma.payment.updateMany({
    where: { status: "pending", expiresAt: { lt: new Date() } },
    data: { status: "expired" },
  });
}
