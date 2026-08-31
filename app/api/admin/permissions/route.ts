import { NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { listPermissions } from "@/lib/core/roles";

export async function GET() {
  const { error } = await requireApiPermission("users.manage");
  if (error) return error;

  const permissions = await listPermissions();
  return NextResponse.json({ permissions });
}
