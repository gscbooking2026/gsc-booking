import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { getLiveCourtsSnapshot } from "@/lib/core/live-courts";
import { RATE_TIERS } from "@/lib/core/court-slots";
import { parseIdParam } from "@/lib/params";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;
  const dateParam = params.get("date") ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }

  const ids: Record<"branchId" | "courtTypeId" | "sportId", bigint | undefined> = {
    branchId: undefined,
    courtTypeId: undefined,
    sportId: undefined,
  };
  for (const key of ["branchId", "courtTypeId", "sportId"] as const) {
    const raw = params.get(key);
    if (!raw) continue;
    const parsed = parseIdParam(raw);
    if (parsed.error) return NextResponse.json({ error: `Invalid ${key}` }, { status: 400 });
    ids[key] = parsed.id;
  }

  const rateTierParam = params.get("rateTier");
  if (rateTierParam && !RATE_TIERS.includes(rateTierParam as (typeof RATE_TIERS)[number])) {
    return NextResponse.json({ error: "Invalid rateTier" }, { status: 400 });
  }

  const snapshot = await getLiveCourtsSnapshot(
    new Date(`${dateParam}T00:00:00.000Z`),
    ids,
    rateTierParam as (typeof RATE_TIERS)[number] | undefined,
  );
  return NextResponse.json(snapshot);
}
