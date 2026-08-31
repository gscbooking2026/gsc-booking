import "server-only";
import { cache } from "react";
import { createHmac, timingSafeEqual } from "node:crypto";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export type CustomerSession = {
  customerId: string; // bigint id, stringified
  telegramId: string | null;
  name: string;
  creditBalance: number;
};

/** The Mini App sends the signed payload Telegram handed it on every request. */
export const INIT_DATA_HEADER = "x-telegram-init-data";

/** Telegram rejects an initData older than a day; so do we. */
const MAX_INIT_DATA_AGE_SECONDS = 86_400;

/**
 * Verifies the Mini App's `initData` against the bot token, per Telegram's
 * documented scheme: the secret key is HMAC-SHA256 of the token keyed by the
 * literal "WebAppData", and the payload's own `hash` field must match an
 * HMAC of every other field sorted and joined as `key=value` lines.
 *
 * This is the only thing standing between a stranger and another customer's
 * bookings — a request that fails here gets no session, never a fallback.
 */
export function verifyInitData(initData: string, botToken: string): { telegramId: string; name: string } | null {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  const given = Buffer.from(hash, "hex");
  const want = Buffer.from(expected, "hex");
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;

  // A valid signature is replayable forever, so an old payload is refused even
  // though its hash checks out.
  const authDate = Number(params.get("auth_date"));
  if (!authDate || Date.now() / 1000 - authDate > MAX_INIT_DATA_AGE_SECONDS) return null;

  const user = JSON.parse(params.get("user") ?? "null") as
    | { id: number; first_name?: string; last_name?: string; username?: string }
    | null;
  if (!user?.id) return null;

  return {
    telegramId: String(user.id),
    name: [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username || `Telegram ${user.id}`,
  };
}

/**
 * Resolves the caller to a `customers` row, creating one on first open — a
 * customer's first Mini App session is also their sign-up, there's no separate
 * registration step. Wrapped in React's `cache()` so a layout and its pages
 * share one lookup per request, matching `getAdminSession`.
 */
export const getCustomerSession = cache(async (): Promise<CustomerSession | null> => {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const initData = (await headers()).get(INIT_DATA_HEADER);

  let identity: { telegramId: string; name: string } | null = null;

  if (botToken && initData) {
    identity = verifyInitData(initData, botToken);
  } else if (process.env.NODE_ENV !== "production" && process.env.MINI_APP_DEV_CUSTOMER_ID) {
    // Development only, and only when explicitly opted into by env var: the
    // screens are otherwise unreachable in a plain browser tab, since Telegram
    // is the only thing that can mint a valid initData. Never a production path.
    const customer = await prisma.customer.findUnique({
      where: { id: BigInt(process.env.MINI_APP_DEV_CUSTOMER_ID) },
    });
    return customer
      ? {
          customerId: customer.id.toString(),
          telegramId: customer.telegramId,
          name: customer.name,
          creditBalance: Number(customer.creditBalance),
        }
      : null;
  }

  if (!identity) return null;

  const customer = await prisma.customer.upsert({
    where: { telegramId: identity.telegramId },
    update: {},
    create: {
      name: identity.name,
      telegramId: identity.telegramId,
      creditBalance: 0,
      status: "active",
      isActive: true,
    },
  });

  if (!customer.isActive || customer.status === "blocked") return null;

  return {
    customerId: customer.id.toString(),
    telegramId: customer.telegramId,
    name: customer.name,
    creditBalance: Number(customer.creditBalance),
  };
});

/**
 * Route Handler guard, the customer-side twin of `requireApiPermission`.
 * There are no permissions to check — a customer either has a verified
 * Telegram session or has nothing.
 */
export async function requireCustomer(): Promise<
  { session: CustomerSession; error?: undefined } | { session?: undefined; error: NextResponse }
> {
  const session = await getCustomerSession();
  if (!session) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  return { session };
}
