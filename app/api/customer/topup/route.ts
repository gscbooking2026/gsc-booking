import { NextRequest, NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { PaymentError, createTopupPayment, topupInputSchema } from "@/lib/core/payments";

/**
 * Opens an ABA checkout for a credit package.
 *
 * The amount is never taken from the request — only the package id is, and the
 * price is read from the package server-side. A client that could name its own
 * amount could buy any bundle for a cent.
 */
export async function POST(req: NextRequest) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const parsed = topupInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 },
    );
  }

  try {
    const checkout = await createTopupPayment(parsed.data, BigInt(session.customerId));
    return NextResponse.json(checkout, { status: 201 });
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
