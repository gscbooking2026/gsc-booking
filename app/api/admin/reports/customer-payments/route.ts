import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { getCustomerPaymentReport } from "@/lib/core/reports";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("reports.view");
  if (error) return error;

  const params = req.nextUrl.searchParams;
  const dateFrom = params.get("dateFrom");
  const dateTo = params.get("dateTo");
  const method = params.get("method") ?? undefined;

  const report = await getCustomerPaymentReport({
    dateFrom: dateFrom ? new Date(`${dateFrom}T00:00:00.000Z`) : undefined,
    dateTo: dateTo ? new Date(`${dateTo}T23:59:59.999Z`) : undefined,
    method,
  });
  return NextResponse.json(report);
}
