import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { dailySalesQuerySchema, shareDailySalesReport } from "@/lib/core/daily-sales";

/** Share to Telegram (2026-11-19): posts the day's report to the branch's
 *  Booking Update group. */
export async function POST(req: NextRequest) {
  const { error } = await requireApiPermission("reports.view");
  if (error) return error;

  const parsed = dailySalesQuerySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const result = await shareDailySalesReport(parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
