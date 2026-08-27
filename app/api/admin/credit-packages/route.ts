import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  creditPackageInputSchema,
  createCreditPackage,
  listCreditPackages,
  listDeletedCreditPackages,
} from "@/lib/core/credit-packages";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const deleted = req.nextUrl.searchParams.get("deleted") === "true";
  const creditPackages = await (deleted ? listDeletedCreditPackages() : listCreditPackages());
  return NextResponse.json({ creditPackages });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = creditPackageInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const creditPackage = await createCreditPackage(parsed.data, BigInt(session.userId));
  return NextResponse.json({ creditPackage }, { status: 201 });
}
