import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { countAffectedBookings } from "@/lib/core/court-maintenance";
import { parseIdParam } from "@/lib/params";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;
  const courtIdParam = params.get("courtId");
  const startsAtParam = params.get("startsAt");
  const endsAtParam = params.get("endsAt");

  if (!courtIdParam || !startsAtParam || !/^\d{4}-\d{2}-\d{2}$/.test(startsAtParam)) {
    return NextResponse.json({ error: "courtId and startsAt are required" }, { status: 400 });
  }
  const { id: courtId, error: idError } = parseIdParam(courtIdParam);
  if (idError) return idError;
  if (endsAtParam && !/^\d{4}-\d{2}-\d{2}$/.test(endsAtParam)) {
    return NextResponse.json({ error: "Invalid endsAt" }, { status: 400 });
  }

  const count = await countAffectedBookings(
    courtId,
    new Date(`${startsAtParam}T00:00:00.000Z`),
    endsAtParam ? new Date(`${endsAtParam}T00:00:00.000Z`) : null,
  );
  return NextResponse.json({ count });
}
