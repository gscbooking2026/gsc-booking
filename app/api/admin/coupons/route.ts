import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { couponInputSchema, createCoupon, listCoupons, listDeletedCoupons } from "@/lib/core/coupons";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("coupons.manage");
  if (error) return error;

  const deleted = req.nextUrl.searchParams.get("deleted") === "true";
  const coupons = await (deleted ? listDeletedCoupons() : listCoupons());
  return NextResponse.json({ coupons });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("coupons.manage");
  if (error) return error;

  const parsed = couponInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const coupon = await createCoupon(parsed.data, BigInt(session.userId));
    return NextResponse.json({ coupon }, { status: 201 });
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      return NextResponse.json({ error: "A coupon with that redeem code already exists." }, { status: 409 });
    }
    throw e;
  }
}

function isUniqueConstraintError(e: unknown) {
  return typeof e === "object" && e !== null && "code" in e && (e as { code?: string }).code === "P2002";
}
