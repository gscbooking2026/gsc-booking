import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { dailySalesQuerySchema, getDailySalesReport } from "@/lib/core/daily-sales";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("reports.view");
  if (error) return error;

  const parsed = dailySalesQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
  }
  return NextResponse.json(await getDailySalesReport(parsed.data));
}
