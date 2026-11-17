import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { listRoles, listRolesPage, roleListQuerySchema } from "@/lib/core/roles";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("users.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;

  // Paged mode — Settings › Roles (2026-11-02): `limit` and `offset` plus the
  // sort, which has to run here for paging to mean anything. Without `limit`
  // this stays the full list the Users drawer's role picker asks for.
  if (params.has("limit")) {
    const parsed = roleListQuerySchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
    }
    return NextResponse.json(await listRolesPage(parsed.data));
  }

  const roles = await listRoles();
  return NextResponse.json({ roles });
}
