import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  creditAdjustmentTypeInputSchema,
  createCreditAdjustmentType,
  listCreditAdjustmentTypes,
  listDeletedCreditAdjustmentTypes,
} from "@/lib/core/credit-adjustment-types";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const deleted = req.nextUrl.searchParams.get("deleted") === "true";
  const creditAdjustmentTypes = await (deleted ? listDeletedCreditAdjustmentTypes() : listCreditAdjustmentTypes());
  return NextResponse.json({ creditAdjustmentTypes });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = creditAdjustmentTypeInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const creditAdjustmentType = await createCreditAdjustmentType(parsed.data, BigInt(session.userId));
  return NextResponse.json({ creditAdjustmentType }, { status: 201 });
}
