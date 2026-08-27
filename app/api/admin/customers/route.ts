import { NextRequest, NextResponse } from "next/server";
import { requireApiPermission } from "@/lib/auth/admin-auth";
import { createCustomer, customerInputSchema, listCustomers, searchCustomers } from "@/lib/core/customers";

export async function GET(req: NextRequest) {
  const { error } = await requireApiPermission("customers.manage");
  if (error) return error;

  if (req.nextUrl.searchParams.has("q")) {
    const customers = await searchCustomers(req.nextUrl.searchParams.get("q") ?? "");
    return NextResponse.json({ customers });
  }

  const customers = await listCustomers();
  return NextResponse.json({ customers });
}

export async function POST(req: NextRequest) {
  const { error, session } = await requireApiPermission("customers.manage");
  if (error) return error;

  const parsed = customerInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  try {
    const customer = await createCustomer(parsed.data, BigInt(session.userId));
    return NextResponse.json({ customer }, { status: 201 });
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      return NextResponse.json({ error: "A customer with that Telegram ID already exists." }, { status: 409 });
    }
    throw e;
  }
}

function isUniqueConstraintError(e: unknown) {
  return typeof e === "object" && e !== null && "code" in e && (e as { code?: string }).code === "P2002";
}
