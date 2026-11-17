import { SignJWT, jwtVerify } from "jose";

/** Cookie the Mini App carries a verified customer session in. */
export const CUSTOMER_SESSION_COOKIE = "customer_session";

/** How long a session cookie is trusted before the client must re-verify initData. */
export const CUSTOMER_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24;

export type CustomerSessionClaims = {
  customerId: string;
  telegramId: string;
};

function getSecretKey(): Uint8Array {
  const secret = process.env.CUSTOMER_SESSION_SECRET;
  if (!secret) throw new Error("CUSTOMER_SESSION_SECRET is not set");
  return new TextEncoder().encode(secret);
}

export async function signCustomerSessionToken(
  claims: CustomerSessionClaims,
  options?: { expiresAtSeconds?: number },
): Promise<string> {
  const expiresAt =
    options?.expiresAtSeconds ??
    Math.floor(Date.now() / 1000) + CUSTOMER_SESSION_MAX_AGE_SECONDS;

  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(getSecretKey());
}

/**
 * Returns the claims for a validly-signed, unexpired token, or null for
 * anything else — bad signature, wrong secret, expired, malformed input.
 * Never throws: an invalid cookie should fall back to re-verifying initData,
 * not break the request.
 */
export async function verifyCustomerSessionToken(
  token: string,
): Promise<CustomerSessionClaims | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey());
    if (
      typeof payload.customerId !== "string" ||
      typeof payload.telegramId !== "string"
    )
      return null;
    return { customerId: payload.customerId, telegramId: payload.telegramId };
  } catch {
    return null;
  }
}
