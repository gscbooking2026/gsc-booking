import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { branchInputSchema, createBranch, listBranches, listDeletedBranches } from "@/lib/core/branches";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const deleted = req.nextUrl.searchParams.get("deleted") === "true";
  const branches = await (deleted ? listDeletedBranches() : listBranches());
  return NextResponse.json({ branches });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = branchInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const branch = await createBranch(parsed.data, BigInt(session.userId));
  return NextResponse.json({ branch }, { status: 201 });
}
