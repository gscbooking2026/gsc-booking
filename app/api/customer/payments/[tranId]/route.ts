import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import {
  PaymentError,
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

  try {
    await expireStalePayments();
    await settlePayment(tranId);
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }

  const payment = await getPaymentForCustomer(tranId, BigInt(session.customerId));

  return NextResponse.json({
    tranId,
    status: payment?.status ?? "unknown",
    credits: payment?.creditsGranted != null ? Number(payment.creditsGranted) : null,
    amount: payment ? Number(payment.amount) : null,
  });
}
