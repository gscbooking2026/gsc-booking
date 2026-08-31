import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { blockSlot, unblockSlot, slotBlockInputSchema } from "@/lib/core/court-slot-blocks";
import { hhmmToDate } from "@/lib/time";
import { parseIdParam } from "@/lib/params";

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const parsed = slotBlockInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const block = await blockSlot(parsed.data, BigInt(session.userId));
    return NextResponse.json({ block }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed to block slot." }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  const { error } = await requireApiPermission("bookings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;
  const courtIdParam = params.get("courtId");
  const slotDateParam = params.get("slotDate");
  const hourParam = params.get("hour");

  if (!courtIdParam || !slotDateParam || !hourParam) {
    return NextResponse.json({ error: "courtId, slotDate and hour are required" }, { status: 400 });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDateParam) || !/^\d{2}:\d{2}$/.test(hourParam)) {
    return NextResponse.json({ error: "Invalid slotDate or hour" }, { status: 400 });
  }

  const { id: courtId, error: idError } = parseIdParam(courtIdParam);
  if (idError) return idError;

  await unblockSlot(courtId, new Date(`${slotDateParam}T00:00:00.000Z`), hhmmToDate(hourParam));
  return NextResponse.json({ success: true });
}
