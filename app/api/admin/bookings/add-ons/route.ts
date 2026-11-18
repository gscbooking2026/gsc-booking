import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { listBranchAddOns } from "@/lib/core/add-ons";
import { parseIdParam } from "@/lib/params";

/** The walk-in drawer's add-on picker (2026-11-18): what the branch offers
 *  right now. Under bookings.manage, not settings.manage — desk staff book
 *  add-ons without being able to edit them. */
export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const { id: branchId, error: idError } = parseIdParam(req.nextUrl.searchParams.get("branchId") ?? "");
  if (idError) return idError;

  return NextResponse.json({ addOns: await listBranchAddOns(branchId) });
}
