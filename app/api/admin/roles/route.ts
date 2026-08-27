import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { listRoles } from "@/lib/core/roles";

export async function GET() {
  const { error } = await requireApiPermission("users.manage");
  if (error) return error;

  const roles = await listRoles();
  return NextResponse.json({ roles });
}
