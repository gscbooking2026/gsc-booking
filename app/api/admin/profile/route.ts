import { NextRequest, NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth/admin-auth";
import { getProfile, updateOwnProfile, updateProfileInputSchema } from "@/lib/core/profile";

/**
 * Self-service — scoped to the caller's own account, so there's no permission
 * check beyond being signed in. The id always comes from the session, never
 * from the request body, which is what keeps this from becoming a way to edit
 * somebody else's user row.
 */
export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  return NextResponse.json({ profile: await getProfile(BigInt(session.userId)) });
}

export async function PATCH(req: NextRequest) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = updateProfileInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const profile = await updateOwnProfile(BigInt(session.userId), parsed.data);
    return NextResponse.json({ profile });
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      return NextResponse.json({ error: "That email is already taken." }, { status: 409 });
    }
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed to update profile." }, { status: 400 });
  }
}

function isUniqueConstraintError(e: unknown) {
  return typeof e === "object" && e !== null && "code" in e && (e as { code?: string }).code === "P2002";
}
