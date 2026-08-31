import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { getCustomerLedger } from "@/lib/core/customers";
import { parseIdParam } from "@/lib/params";

export async function GET(_req: NextRequest, { params }: RouteContext<"/api/admin/customers/[id]/ledger">) {
  const { error } = await requireApiPermission("customers.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const ledger = await getCustomerLedger(id);
  return NextResponse.json(ledger);
}
