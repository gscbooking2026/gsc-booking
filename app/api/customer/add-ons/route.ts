import { NextRequest, NextResponse } from "next/server";
import { map } from "lodash-es";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { listBranchAddOns } from "@/lib/core/add-ons";
import { parseIdParam } from "@/lib/params";

/** The add-ons a branch offers, for the Mini App's Add-ons drawer on the
 *  payment step (2026-11-18). Staff-only fields (internal note, coupon flag)
 *  never reach the customer. */
export async function GET(req: NextRequest) {
  const { error } = await requireCustomer();
  if (error) return error;

  const { id: branchId, error: idError } = parseIdParam(req.nextUrl.searchParams.get("branchId") ?? "");
  if (idError) return idError;

  const addOns = await listBranchAddOns(branchId);
  return NextResponse.json({
    addOns: map(addOns, (a) => ({
      id: a.id.toString(),
      name: a.name,
      price: a.price,
      priceUnit: a.priceUnit,
      imageUrl: a.imageUrl,
    })),
  });
}
