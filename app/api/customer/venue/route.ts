import { NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { getCustomerVenueSummary } from "@/lib/core/customer-venue";

/** The branch + per-sport court counts Home's hero photo and quick-pick tiles need. */
export async function GET() {
  const { error } = await requireCustomer();
  if (error) return error;

  const venue = await getCustomerVenueSummary();
  if (!venue) {
    return NextResponse.json(
      { error: "No active branch configured." },
      { status: 404 },
    );
  }
  return NextResponse.json(venue);
}
