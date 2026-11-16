import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  creditPackageInputSchema,
  creditPackageListQuerySchema,
  createCreditPackage,
  listCreditPackages,
  listCreditPackagesPage,
  listDeletedCreditPackages,
} from "@/lib/core/credit-packages";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;

  // Paged mode — Settings › Credit Packages (2026-11-02): `limit` and
  // `offset`, plus the sort that has to run here for paging to mean anything.
  // Without `limit` this stays the full list it always was.
  if (params.has("limit")) {
    const parsed = creditPackageListQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
    }
    return NextResponse.json(await listCreditPackagesPage(parsed.data));
  }

  const deleted = params.get("deleted") === "true";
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
