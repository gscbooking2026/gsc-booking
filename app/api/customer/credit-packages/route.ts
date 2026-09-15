import { NextResponse } from "next/server";
import { map } from "lodash-es";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { listCreditPackages } from "@/lib/core/credit-packages";

/** The top-up bundles the Mini App offers. Admin-managed via
 *  /admin/settings/credit-packages; inactive and soft-deleted ones never
 *  reach a customer. */
export async function GET() {
  const { error } = await requireCustomer();
  if (error) return error;

  const creditPackages = await listCreditPackages();

  return NextResponse.json({
    creditPackages: map(
      creditPackages.filter((p) => p.isActive),
      (p) => ({
        id: p.id.toString(),
        name: p.name,
        credits: Number(p.credits),
        price: Number(p.price),
        badge: p.badge,
      }),
    ),
  });
}
