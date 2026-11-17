import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  BookingError,
  cancelBooking,
  confirmPendingBooking,
  confirmPendingInputSchema,
  getBooking,
  updateBooking,
  updateBookingInputSchema,
} from "@/lib/core/bookings";
import { parseIdParam } from "@/lib/params";
import { z } from "zod";

/** PATCH carries one of three bodies: the cancel command, Mark as Paid
 *  (`status: "paid"` + how it was paid), or a full replacement of the
 *  booking's details. The two command shapes are checked first — each carries
 *  a `status` literal an edit body never has, so neither can be mistaken for
 *  an edit. */
const cancelSchema = z.object({
  status: z.literal("cancelled"),
  /** "Cancel and refund" (2026-10-06): hand what was paid back as credit.
   *  Absent or false is "Cancel, no refund". */
  refund: z.boolean().optional(),
});

export async function GET(_req: NextRequest, { params }: RouteContext<"/api/admin/bookings/[id]">) {
  const { error } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const booking = await getBooking(id);
  if (!booking) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ booking });
}

export async function PATCH(req: NextRequest, { params }: RouteContext<"/api/admin/bookings/[id]">) {
  const { error, session } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const body = await req.json().catch(() => null);

  try {
    const cancel = cancelSchema.safeParse(body);
    if (cancel.success) {
      // Staff may also cancel a "Pay later" booking (2026-09-25).
      const { booking, refunded, creditBalance } = await cancelBooking(id, BigInt(session.userId), {
        allowStaffPending: true,
        ...(cancel.data.refund ? { refundCreditToCustomer: true } : {}),
      });
      return NextResponse.json({ booking, refund: { amount: refunded, creditBalance } });
    }

    const confirm = confirmPendingInputSchema.safeParse(body);
    if (confirm.success) {
      const booking = await confirmPendingBooking(id, confirm.data, BigInt(session.userId));
      return NextResponse.json({ booking });
    }

    const parsed = updateBookingInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
    }

    const booking = await updateBooking(id, parsed.data, BigInt(session.userId));
    return NextResponse.json({ booking });
  } catch (e) {
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
