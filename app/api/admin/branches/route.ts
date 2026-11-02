import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  branchInputSchema,
  branchListQuerySchema,
  createBranch,
  listBranches,
  listBranchesPage,
  listDeletedBranches,
} from "@/lib/core/branches";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;

  // Paged mode — Settings › Branches (2026-11-02): `limit` and `offset`, plus
  // the sort that has to run here for paging to mean anything. Without `limit`
  // this stays the full list every branch picker asks for.
  if (params.has("limit")) {
    const parsed = branchListQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
    }
    return NextResponse.json(await listBranchesPage(parsed.data));
  }

  const deleted = params.get("deleted") === "true";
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
