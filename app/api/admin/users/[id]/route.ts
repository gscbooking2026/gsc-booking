import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { updateUserInputSchema, deleteUser, updateUser } from "@/lib/core/users";
import { parseIdParam } from "@/lib/params";

export async function PATCH(req: NextRequest, { params }: RouteContext<"/api/admin/users/[id]">) {
  const { error, session } = await requireApiPermission("users.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  const parsed = updateUserInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const user = await updateUser(id, parsed.data, BigInt(session.userId));
    return NextResponse.json({ user });
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      return NextResponse.json({ error: "That email is already taken." }, { status: 409 });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed to update user." }, { status: 400 });
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteContext<"/api/admin/users/[id]">) {
  const { error, session } = await requireApiPermission("users.manage");
  if (error) return error;

  const { id: rawId } = await params;
  const { id, error: idError } = parseIdParam(rawId);
  if (idError) return idError;

  if (id.toString() === session.userId) {
    return NextResponse.json({ error: "You can't delete your own account." }, { status: 400 });
  }

  await deleteUser(id);
  return NextResponse.json({ ok: true });
}

function isUniqueConstraintError(e: unknown) {
  return typeof e === "object" && e !== null && "code" in e && (e as { code?: string }).code === "P2002";
}
