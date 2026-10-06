import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { PaymentError, abandonBookingPayment } from "@/lib/core/payments";

/**
 * The customer backed out of a booking checkout (2026-10-06): release the
 * court now rather than at the hold's expiry — unless ABA says it was paid.
 * `outcome`: "paid" (stay on the confirming screen; the poll shows the
 * receipt), "released" or "unchanged" (already settled or expired).
 */
export async function POST(
  _req: NextRequest,
  { params }: RouteContext<"/api/customer/payments/[tranId]/abandon">,
) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const { tranId } = await params;
  try {
    const result = await abandonBookingPayment(tranId, BigInt(session.customerId));
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
