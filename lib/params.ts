import { NextResponse } from "next/server";

/** Parses a route param into a BigInt id, or a ready-to-return 400 response. */
export function parseIdParam(id: string): { id: bigint; error?: undefined } | { id?: undefined; error: NextResponse } {
  if (!/^\d+$/.test(id)) {
    return { error: NextResponse.json({ error: "Invalid id" }, { status: 400 }) };
  }
  return { id: BigInt(id) };
}
