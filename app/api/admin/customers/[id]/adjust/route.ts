import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { adjustCustomerCredit, creditAdjustmentInputSchema } from "@/lib/core/customers";
import { parseIdParam } from "@/lib/params";

export async function POST(req: NextRequest, { params }: RouteContext<"/api/admin/customers/[id]/adjust">) {
  const { error } = await requireApiPermission("customers.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = creditAdjustmentInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const entry = await adjustCustomerCredit(id, parsed.data);
    return NextResponse.json({ entry }, { status: 201 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to adjust credit." },
      { status: 400 },
    );
  }
}
