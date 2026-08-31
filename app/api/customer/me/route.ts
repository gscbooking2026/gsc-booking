import { NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";

export async function GET() {
  const { error, session } = await requireCustomer();
  if (error) return error;

  return NextResponse.json({ customer: session });
}
