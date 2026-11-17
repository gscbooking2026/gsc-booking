import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  createUserInputSchema,
  userListQuerySchema,
  createUser,
  listUsers,
  listUsersPage,
  listDeletedUsers,
} from "@/lib/core/users";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("users.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;

  // Paged mode — Settings › Users (2026-11-02): `limit` and `offset` plus the
  // sort, which has to run here for paging to mean anything. Without `limit`
  // this stays the full list.
  if (params.has("limit")) {
    const parsed = userListQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
    }
    return NextResponse.json(await listUsersPage(parsed.data));
  }

  const deleted = params.get("deleted") === "true";
  const users = await (deleted ? listDeletedUsers() : listUsers());
  return NextResponse.json({ users });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("users.manage");
  if (error) return error;

  const parsed = createUserInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const user = await createUser(parsed.data, BigInt(session.userId));
    return NextResponse.json({ user }, { status: 201 });
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      return NextResponse.json({ error: "That email is already taken." }, { status: 409 });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed to create user." }, { status: 400 });
  }
}

function isUniqueConstraintError(e: unknown) {
  return typeof e === "object" && e !== null && "code" in e && (e as { code?: string }).code === "P2002";
}
