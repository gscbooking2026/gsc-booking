import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  trainerInputSchema,
  trainerListQuerySchema,
  createTrainer,
  listTrainers,
  listTrainersPage,
  listDeletedTrainers,
} from "@/lib/core/trainers";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;

  // Paged mode — Settings › Trainers (2026-11-02): `limit` and `offset`, plus
  // the search, chip and sort that have to run here for paging to mean
  // anything. Without `limit` this stays the full list.
  if (params.has("limit")) {
    const parsed = trainerListQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
    }
    return NextResponse.json(await listTrainersPage(parsed.data));
  }

  const deleted = params.get("deleted") === "true";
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
