import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { trainerInputSchema, createTrainer, listTrainers, listDeletedTrainers } from "@/lib/core/trainers";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const deleted = req.nextUrl.searchParams.get("deleted") === "true";
  const trainers = await (deleted ? listDeletedTrainers() : listTrainers());
  return NextResponse.json({ trainers });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = trainerInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const trainer = await createTrainer(parsed.data, BigInt(session.userId));
  return NextResponse.json({ trainer }, { status: 201 });
}
