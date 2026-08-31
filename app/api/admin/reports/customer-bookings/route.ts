import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { getCustomerBookingReport } from "@/lib/core/reports";

export async function GET() {
  const { error } = await requireApiPermission("reports.view");
  if (error) return error;

  const rows = await getCustomerBookingReport();
  return NextResponse.json({ rows });
}
