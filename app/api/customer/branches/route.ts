import { NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { getCustomerBranches } from "@/lib/core/customer-venue";

/** All active branches for Home's location grid. */
export async function GET() {
  const { error } = await requireCustomer();
  if (error) return error;

  const branches = await getCustomerBranches();
  return NextResponse.json({ branches });
}
