import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { BookingError } from "@/lib/core/bookings";
import { modifyBookingInputSchema, requestModification } from "@/lib/core/booking-modifications";
import { notifyBookingModified } from "@/lib/core/booking-notice";
import { notifyModificationRefund } from "@/lib/core/refund-notice";
import { PaymentError } from "@/lib/core/payments";
import { parseIdParam } from "@/lib/params";

/**
 * Confirms a change to the customer's booking (2026-09-26). Cheaper or
 * covered by credit → applied now; otherwise an ABA checkout for the rest and
 * the change applies once it is paid (settlePayment).
 */
export async function POST(req: NextRequest, { params }: RouteContext<"/api/customer/bookings/[id]/modify">) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = modifyBookingInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const result = await requestModification(id, BigInt(session.customerId), parsed.data);

    if (result.status === "pending") {
      // Only the reference and the expiry, as for a new booking: the Mini App
      // opens the checkout through /pay/open?tranId.
      return NextResponse.json({
        status: result.status,
        difference: result.difference,
        creditApplied: result.creditApplied,
        bankDue: result.bankDue,
        payment: { tranId: result.payment.tranId, expiresAt: result.payment.expiresAt.toISOString() },
      });
    }

    // Applied and committed — neither throws, so the response is unaffected.
    // A cheaper change also gets CREDIT REFUNDED (2026-10-01). Only this
    // path can refund: a change paid through ABA always costs more.
    await notifyBookingModified({ id: result.modificationId });
    if (result.refunded > 0) await notifyModificationRefund(result.modificationId);
    return NextResponse.json({
      status: result.status,
      difference: result.difference,
      creditApplied: result.creditApplied,
      refunded: result.refunded,
    });
  } catch (e) {
    if (e instanceof BookingError || e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
