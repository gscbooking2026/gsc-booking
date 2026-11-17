import "server-only";
import { cache } from "react";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  CUSTOMER_SESSION_COOKIE,
  CUSTOMER_SESSION_MAX_AGE_SECONDS,
  signCustomerSessionToken,
  verifyCustomerSessionToken,
} from "@/lib/auth/customer-session-token";

export type CustomerSession = {
  customerId: string; // bigint id, stringified
  telegramId: string | null;
  name: string;
  creditBalance: number;
};

/** The Mini App sends the signed payload Telegram handed it on every request. */
export const INIT_DATA_HEADER = "x-telegram-init-data";

/**
 * The `customer_session` cookie is `SameSite=None` so it still works inside
 * Telegram Web/Desktop's cross-origin iframe — which also makes it sendable
 * by a third-party site's cross-site request. A plain HTML form can't set a
 * custom header, and cross-origin JS needs CORS approval this app never
 * grants, so requiring this header on the cookie fast path is enough to keep
 * a forged cross-site request from riding the cookie. The Mini App frontend
 * sends it on every request (app/(mini-app)/_lib/api.ts); its value is never
 * checked, only its presence.
 */
export const MINI_APP_REQUEST_HEADER = "x-mini-app-request";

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
export function verifyInitData(
  initData: string,
  botToken: string,
): { telegramId: string; name: string; username?: string } | null {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secretKey = createHmac("sha256", "WebAppData")
    .update(botToken)
    .digest();
  const expected = createHmac("sha256", secretKey)
    .update(dataCheckString)
    .digest("hex");

  const given = Buffer.from(hash, "hex");
  const want = Buffer.from(expected, "hex");
  if (given.length !== want.length || !timingSafeEqual(given, want))
    return null;

  // A valid signature is replayable forever, so an old payload is refused even
  // though its hash checks out.
  const authDate = Number(params.get("auth_date"));
  if (!authDate || Date.now() / 1000 - authDate > MAX_INIT_DATA_AGE_SECONDS)
    return null;

  const user = JSON.parse(params.get("user") ?? "null") as {
    id: number;
    first_name?: string;
    last_name?: string;
    username?: string;
  } | null;
  if (!user?.id) return null;

  return {
    telegramId: String(user.id),
    name:
      [user.first_name, user.last_name].filter(Boolean).join(" ") ||
      user.username ||
      `Telegram ${user.id}`,
    username: user.username,
  };
}

function toCustomerSession(customer: {
  id: bigint;
  telegramId: string | null;
  name: string;
  creditBalance: unknown;
}): CustomerSession {
  return {
    customerId: customer.id.toString(),
    telegramId: customer.telegramId,
    name: customer.name,
    creditBalance: Number(customer.creditBalance),
  };
}

/**
 * Fast path: a valid session cookie identifies the customer without
 * recomputing the initData HMAC or upserting on every request. Returns null
 * (never throws) for a missing, expired, or tampered cookie so the caller
 * falls back to full initData verification.
 */
async function customerFromSessionCookie(): Promise<CustomerSession | null> {
  const token = (await cookies()).get(CUSTOMER_SESSION_COOKIE)?.value;

  if (!token) return null;

  if (!(await headers()).get(MINI_APP_REQUEST_HEADER)) return null;

  const claims = await verifyCustomerSessionToken(token);

  if (!claims) return null;

  const customer = await prisma.customer.findUnique({
    where: { id: BigInt(claims.customerId) },
  });
  if (
    !customer ||
    !customer.isActive ||
    customer.status === "blocked" ||
    customer.status === "inactive"
  )
    return null;

  return toCustomerSession(customer);
}

/**
 * Resolves the caller to a `customers` row, creating one on first open — a
 * customer's first Mini App session is also their sign-up, there's no separate
 * registration step. Wrapped in React's `cache()` so a layout and its pages
 * share one lookup per request, matching `getAdminSession`.
 */
export const getCustomerSession = cache(
  async (): Promise<CustomerSession | null> => {
    const fromSessionCookie = await customerFromSessionCookie();

    if (fromSessionCookie) return fromSessionCookie;

    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const initData = (await headers()).get(INIT_DATA_HEADER);

    let identity: {
      telegramId: string;
      name: string;
      username?: string;
    } | null = null;

    if (botToken && initData) {
      identity = verifyInitData(initData, botToken);
    } else if (
      process.env.NODE_ENV !== "production" &&
      process.env.MINI_APP_DEV_CUSTOMER_ID
    ) {
      // Development only, and only when explicitly opted into by env var: the
      // screens are otherwise unreachable in a plain browser tab, since Telegram
      // is the only thing that can mint a valid initData. Never a production path.
      const customer = await prisma.customer.findUnique({
        where: { id: BigInt(process.env.MINI_APP_DEV_CUSTOMER_ID) },
      });
      return customer ? toCustomerSession(customer) : null;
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
        username: identity.username,
      },
    });

    if (
      !customer.isActive ||
      customer.status === "blocked" ||
      customer.status === "inactive"
    )
      return null;

    const token = await signCustomerSessionToken({
      customerId: customer.id.toString(),
      telegramId: identity.telegramId,
    });
    try {
      (await cookies()).set(CUSTOMER_SESSION_COOKIE, token, {
        httpOnly: true,
        // Always secure, even in dev: SameSite=None requires it, and Telegram
        // only ever loads the Mini App over https anyway.
        secure: true,
        // Telegram Web/Desktop embed the Mini App in a cross-origin iframe,
        // so Lax would silently never send this cookie there.
        sameSite: "none",
        path: "/",
        maxAge: CUSTOMER_SESSION_MAX_AGE_SECONDS,
      });
    } catch {
      // getCustomerSession() can also run during Server Component rendering
      // (e.g. a layout), where the cookie store is read-only. The request
      // still succeeds off freshly-verified initData; the next request that
      // hits a Route Handler will set the cookie.
    }

    return toCustomerSession(customer);
  },
);

/**
 * Route Handler guard, the customer-side twin of `requireApiPermission`.
 * There are no permissions to check — a customer either has a verified
 * Telegram session or has nothing.
 */
export async function requireCustomer(): Promise<
  | { session: CustomerSession; error?: undefined }
  | { session?: undefined; error: NextResponse }
> {
  const session = await getCustomerSession();
  if (!session) {
    return {
      error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  return { session };
}
