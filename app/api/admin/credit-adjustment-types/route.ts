import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  creditAdjustmentTypeInputSchema,
  creditAdjustmentTypeListQuerySchema,
  createCreditAdjustmentType,
  listCreditAdjustmentTypes,
  listCreditAdjustmentTypesPage,
  listDeletedCreditAdjustmentTypes,
} from "@/lib/core/credit-adjustment-types";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;

  // Paged mode — Settings › Credit Adjustment Types (2026-11-02): `limit` and
  // `offset`, plus the sort that has to run here for paging to mean anything.
  // Without `limit` this stays the full list the customer ledger's adjustment
  // picker asks for.
  if (params.has("limit")) {
    const parsed = creditAdjustmentTypeListQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
    }
    return NextResponse.json(await listCreditAdjustmentTypesPage(parsed.data));
  }

  const deleted = params.get("deleted") === "true";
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
