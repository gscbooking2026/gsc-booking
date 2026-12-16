import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import {
  PaymentError,
  bookingNosOfPayment,
  expireStalePayments,
  getPaymentForCustomer,
  settlePayment,
} from "@/lib/core/payments";

/**
 * The Mini App's payment poll — and the second of the two settlement paths.
 *
 * It does not merely report stored status: it calls settlePayment, which
 * re-checks with ABA and credits if approved. That is what keeps the flow
 * working when the push-back never arrives (a lost webhook, or local
 * development where PayWay cannot reach localhost at all).
 */
export async function GET(_req: NextRequest, { params }: RouteContext<"/api/customer/payments/[tranId]">) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const { tranId } = await params;

  // 404 rather than 403 for someone else's payment: a 403 would confirm the
  // reference exists.
  const owned = await getPaymentForCustomer(tranId, BigInt(session.customerId));
  if (!owned) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // C2: settlePayment's own return is the source of truth for `settledAs` —
  // set directly from which branch its booking claim actually took, never
  // inferred from `payment.status` afterward (both branches leave a
  // booking-purpose payment "confirmed", which is exactly what let
  // book-client.tsx show the "YOU'RE BOOKED!" receipt for a hold that
  // actually lapsed and was credited instead).
  let settleResult: Awaited<ReturnType<typeof settlePayment>> | null = null;
  try {
    await expireStalePayments();
    settleResult = await settlePayment(tranId);
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    // Anything else here came from further down the stack — most likely
    // checkTransaction's own transport call to PayWay blipping mid-poll
    // (PaywayError("... was unreachable", "transport")) — not from a
    // PaymentError construction site, so it was never authored as a
    // customer-safe message. Letting it rethrow would leave Next's own
    // framework 500 (no JSON body) to reach the client, and
    // customerFetcher's fallback message for a bodyless 500 is a raw
    // developer string ("Request to ... failed (500)"), not something to
    // show a customer. Log the real cause for operators and answer with a
    // fixed, literal, non-500 status instead — 503, "try again shortly" —
    // that topup-sheet.tsx's poll recognises as transient and keeps polling
    // through, the same way a dropped connection does.
    console.error("[payway] poll settlement failed", {
      tranId,
      error: e instanceof Error ? e.message : e,
    });
    return NextResponse.json(
      { error: "Temporarily unable to check this payment. Please try again shortly." },
      { status: 503 },
    );
  }

  const payment = await getPaymentForCustomer(tranId, BigInt(session.customerId));

  return NextResponse.json({
    tranId,
    status: payment?.status ?? "unknown",
    settledAs: settleResult?.settledAs ?? null,
    // The second axis: WHY a booking payment became credit. `settledAs`
    // decides which screen the customer sees; both credit reasons show the
    // same one, and this decides its words. Without it the client can only
    // tell the commoner story — "that hold lapsed" — which is untrue, and
    // alarming, for the customer whose hold was fine and whose credits are
    // still sitting in their balance untouched.
    creditedReason: settleResult?.creditedReason ?? null,
    // For the receipt: a booking gets its number once paid (2026-12-16).
    bookingNo:
      payment && settleResult?.settledAs === "booking"
        ? await bookingNosOfPayment(payment)
        : null,
    credits: payment?.creditsGranted != null ? Number(payment.creditsGranted) : null,
    amount: payment ? Number(payment.amount) : null,
  });
}
