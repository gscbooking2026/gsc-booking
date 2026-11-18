import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import {
  addOnInputSchema,
  addOnListQuerySchema,
  createAddOn,
  listAddOnsPage,
  listDeletedAddOns,
} from "@/lib/core/add-ons";

/** Settings › Add-Ons (2026-11-18): paged list, or `?deleted=true` for the
 *  deleted ones the restore dialog shows. */
export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("settings.manage");
  if (error) return error;

  const params = req.nextUrl.searchParams;
  if (params.get("deleted") === "true") {
    return NextResponse.json({ addOns: await listDeletedAddOns() });
  }

  const parsed = addOnListQuerySchema.safeParse(Object.fromEntries(params));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid query" }, { status: 400 });
  }
  return NextResponse.json(await listAddOnsPage(parsed.data));
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("settings.manage");
  if (error) return error;

  const parsed = addOnInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const addOn = await createAddOn(parsed.data, BigInt(session.userId));
  return NextResponse.json({ addOn }, { status: 201 });
}
