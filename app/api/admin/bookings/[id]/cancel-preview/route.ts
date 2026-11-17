import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { BookingError, getCancelRefundPreview } from "@/lib/core/bookings";
import { parseIdParam } from "@/lib/params";

/** What the admin cancel dialog shows when staff turn on "Refund to credit":
 *  the customer, their credit now, the refund, and the credit after. */
export async function GET(
  _req: NextRequest,
  { params }: RouteContext<"/api/admin/bookings/[id]/cancel-preview">,
) {
  const { error } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  try {
    const preview = await getCancelRefundPreview(id);
    return NextResponse.json({ preview });
  } catch (e) {
    if (e instanceof BookingError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
