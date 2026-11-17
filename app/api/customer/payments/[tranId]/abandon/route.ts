import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { PaymentError, abandonCheckout } from "@/lib/core/payments";

/**
 * The customer backed out of a checkout (2026-10-06) — a booking (court
 * released now, not at the hold's expiry), a booking change (2026-10-19) or
 * a top-up — unless ABA says it
 * was paid. `outcome`: "paid" (stay on the confirming screen; the poll shows
 * the result), "released" or "unchanged" (already settled or ended).
 */
export async function POST(
  _req: NextRequest,
  { params }: RouteContext<"/api/customer/payments/[tranId]/abandon">,
) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const { tranId } = await params;
  try {
    const result = await abandonCheckout(tranId, BigInt(session.customerId));
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
