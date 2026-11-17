import { createHmac, randomInt } from "node:crypto";

/**
 * ABA PayWay protocol client. Ported from vt-api-payway's
 * src/lib/payment/payway/payway.service.ts, with its NestJS DI, axios and
 * dayjs dependencies dropped and four of its bugs fixed — see
 * docs/superpowers/specs/2026-09-15-aba-payway-design.md section 3.
 *
 * Nothing here touches Prisma or next/*: this file knows the wire protocol and
 * nothing about what a payment means to us. That boundary is what lets the
 * hashing and status mapping be unit-tested without a database.
 */

/**
 * PayWay's req_time, documented as UTC YYYYMMDDHHmmss.
 *
 * Hand-formatted rather than delegated to a format string: the reference's
 * dayjs pattern "YYYYMMDDHms" used unpadded H/m/s, so 09:05:03 produced the
 * 11-character "20260915953". PayWay recomputes the hash over whatever we
 * send, so a short timestamp is not a cosmetic issue — it is a rejected
 * transaction with an opaque "wrong hash" code.
 */
export function formatReqTime(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    String(now.getUTCFullYear()) +
    pad(now.getUTCMonth() + 1) +
    pad(now.getUTCDate()) +
    pad(now.getUTCHours()) +
    pad(now.getUTCMinutes()) +
    pad(now.getUTCSeconds())
  );
}

/**
 * The field order PayWay concatenates for a purchase request's hash. This is
 * protocol, not preference — PayWay rebuilds the same string server-side and
 * rejects a mismatch, so reordering this array breaks every transaction.
 */
export const CREATE_TRANSACTION_HASH_ORDER = [
  "req_time",
  "merchant_id",
  "tran_id",
  "amount",
  "items",
  "ctid",
  "firstname",
  "lastname",
  "email",
  "phone",
  "type",
  "payment_option",
  "return_url",
  "cancel_url",
  "continue_success_url",
  "return_deeplink",
  "currency",
  "custom_fields",
  "return_params",
  "lifetime",
  "skip_success_page",
] as const;

/** check-transaction-2 and transaction-detail hash only these three. */
export const CHECK_TRANSACTION_HASH_ORDER = [
  "req_time",
  "merchant_id",
  "tran_id",
] as const;

/**
 * HMAC-SHA512 over the named fields concatenated in order, base64-encoded.
 *
 * Takes the same `Record<string, string>` that gets posted, rather than a
 * request object stringified separately — the reference hashed one
 * representation and sent another, which agrees only as long as every value
 * happens to stringify identically on both sides.
 */
export function hashFields(
  fields: Record<string, string>,
  order: readonly string[],
  apiKey: string,
): string {
  const payload = order.map((key) => fields[key] ?? "").join("");
  return createHmac("sha512", apiKey).update(payload).digest("base64");
}

export type PaywayStatus =
  | "approved"
  | "created"
  | "pending"
  | "declined"
  | "refunded"
  | "cancelled"
  | "wrong-hash"
  | "not-found"
  | "error";

/**
 * PayWay's payment_status_code, per their documented table.
 *
 * `isApproved` is deliberately a separate boolean rather than a
 * `status === "approved"` check at each call site: this is the single
 * predicate that decides whether money moves, and it should be impossible to
 * get subtly wrong by comparing against a misspelled string.
 */
export function mapStatusCode(code: number | null | undefined): {
  status: PaywayStatus;
  isApproved: boolean;
} {
  switch (code) {
    case 0:
      return { status: "approved", isApproved: true };
    case 1:
      return { status: "created", isApproved: false };
    case 2:
      return { status: "pending", isApproved: false };
    case 3:
      return { status: "declined", isApproved: false };
    case 4:
      return { status: "refunded", isApproved: false };
    case 5:
      return { status: "wrong-hash", isApproved: false };
    case 6:
      return { status: "not-found", isApproved: false };
    case 7:
      return { status: "cancelled", isApproved: false };
    default:
      return { status: "error", isApproved: false };
  }
}

const TRAN_ID_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * The venue prefix every transaction reference carries. Top-ups and booking
 * payments share it deliberately: the prefix is decorative, and a payment's
 * kind comes from `Payment.purpose` — never from parsing a tran_id. Nothing
 * in the codebase branches on it.
 *
 * Changing it is a protocol risk, not a cosmetic one. "GSC-260915-K3F9QX2M"
 * is 19 of PayWay's 20-character `tran_id` cap, so a 4-character prefix
 * still fits at exactly 20 and a 5-character one does not — and a tran_id
 * PayWay truncates breaks every later lookup for that payment. The anchored
 * regex in payway.test.ts fails loudly if this grows too long.
 */
const TRAN_ID_PREFIX = "GSC";

/**
 * Our reference for a transaction — e.g. "GSC-260915-K3F9QX2M".
 *
 * Random rather than a running series like booking numbers: a payment
 * reference has no reason to be human-readable (staff see Payment.uuid and
 * the booking number), and randomness removes the read-highest-then-retry
 * collision loop `withBookingNo` needs instead of handling it.
 */
export function generateTranId(now: Date = new Date()): string {
  const yymmdd = formatReqTime(now).slice(2, 8);
  const suffix = Array.from(
    { length: 8 },
    () => TRAN_ID_ALPHABET[randomInt(0, TRAN_ID_ALPHABET.length)],
  ).join("");
  return `${TRAN_ID_PREFIX}-${yymmdd}-${suffix}`;
}

/**
 * Thrown for anything that stops us getting a usable answer from PayWay —
 * transport failure, non-JSON body, or a non-zero status code on purchase.
 *
 * The reference returned a fabricated `{ status: { code: '504' } }` object on
 * transport failure, which callers then read as if it were a normal response;
 * an unreachable gateway silently became a "declined payment". Failures throw
 * here so a caller has to decide, and a half-created checkout never looks like
 * a real one.
 *
 * `definitive` tells a caller whether ABA is actually on record refusing the
 * request, versus us simply failing to get a usable answer. It is true only
 * when PayWay returned a parsed JSON body carrying an explicit non-OK
 * `status.code` — a real business rejection. A dropped `fetch`, a non-JSON
 * body (PayWay answers a gateway timeout with an HTML error page, not JSON —
 * see postForm below), and any other transport-shaped failure leave it
 * `false`: ABA may have processed the request regardless of what we saw, so
 * a caller must not treat those as proof of rejection.
 */
export class PaywayError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly definitive = false,
  ) {
    super(message);
    this.name = "PaywayError";
  }
}

export type PaywayConfig = {
  baseUrl: string;
  merchantId: string;
  apiKey: string;
  returnUrl: string;
  continueSuccessUrl: string;
  /** ABA_PAYWAY_CALLBACK_SECRET — ABA doesn't sign push-backs, so this is
   *  what proves one came from ABA: it rides on the push-back URL we hand
   *  ABA (`pushBackUrl`) and the callback route checks it. Optional here so
   *  checkout still works without it; the callback refuses every push-back
   *  until it is set. */
  callbackSecret?: string;
};

/**
 * One credential set per deployment, read from the environment.
 *
 * The reference carried two full sets and chose between them by reading a
 * database row on every request — a runtime switch this app has no use for,
 * since each environment deploys with its own env vars. Removing it removes
 * the failure where a mis-set row points production traffic at sandbox.
 */
export function paywayConfig(): PaywayConfig {
  const config = {
    baseUrl: process.env.ABA_PAYWAY_BASE_URL,
    merchantId: process.env.ABA_PAYWAY_MERCHANT_ID,
    apiKey: process.env.ABA_PAYWAY_API_KEY,
    returnUrl: process.env.ABA_PAYWAY_RETURN_URL,
    continueSuccessUrl: process.env.ABA_PAYWAY_CONTINUE_SUCCESS_URL,
  };

  const missing = Object.entries(config)
    .filter(([, value]) => !value)
    .map(
      ([key]) =>
        `ABA_PAYWAY_${key.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`,
    );

  if (missing.length > 0) {
    throw new PaywayError(
      `ABA PayWay is not configured: missing ${missing.join(", ")}`,
    );
  }

  return {
    ...(config as Omit<PaywayConfig, "callbackSecret">),
    callbackSecret: process.env.ABA_PAYWAY_CALLBACK_SECRET || undefined,
  };
}

/** The push-back URL handed to ABA: ABA_PAYWAY_RETURN_URL with the callback
 *  secret added as `key`, which ABA sends back to us unchanged. Without a
 *  secret it is the return URL as configured. */
export function pushBackUrl(
  returnUrl: string,
  secret: string | undefined,
): string {
  if (!secret) return returnUrl;
  const url = new URL(returnUrl);
  url.searchParams.set("key", secret);
  return url.toString();
}

/** Whether a URL is an https page on PayWay's own domain. Checked as
 *  `host === domain || host.endsWith("." + domain)`, never a bare substring,
 *  which `payway.com.kh.evil.com` would satisfy. */
function isPaywayPage(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return (
    url.protocol === "https:" &&
    (host === "payway.com.kh" || host.endsWith(".payway.com.kh"))
  );
}

/**
 * The reply PayWay packs into its checkout page's URL: the last path segment
 * of `/checkout/<segment>` is base64 JSON holding the same fields the JSON API
 * sends (`status`, `qr_string`, …). Best-effort — PayWay's page format isn't
 * a documented contract, so anything unreadable yields an empty record and
 * the caller still has the URL itself.
 */
function decodeCheckoutPayload(pageUrl: string): Record<string, unknown> {
  try {
    const segment = new URL(pageUrl).pathname.split("/").filter(Boolean).pop();
    if (!segment) return {};
    const json = Buffer.from(decodeURIComponent(segment), "base64").toString(
      "utf8",
    );
    const parsed: unknown = JSON.parse(json);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Posts a field record as multipart form-data and parses the JSON reply.
 *
 * `acceptCheckoutRedirect` is for `purchase` only: with `abapay_khqr` PayWay
 * answers by redirecting to its hosted checkout page instead of sending JSON,
 * and `fetch` follows it. That page — `res.url` — is the checkout to hand the
 * customer, returned as `checkout_qr_url` alongside whatever reply its URL
 * carries. Refused unless it landed on an https PayWay page, so a redirect
 * elsewhere still fails like any other non-JSON answer.
 */
async function postForm(
  path: string,
  fields: Record<string, string>,
  baseUrl: string,
  { acceptCheckoutRedirect = false }: { acceptCheckoutRedirect?: boolean } = {},
) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);

  // `new URL(path, baseUrl)` drops baseUrl's last path segment unless it
  // ends in "/" — and PayWay's own base URLs are multi-segment paths
  // (.../v1/payments), so a base pasted without a trailing slash would
  // silently retarget every call. Joining explicitly removes that trap.
  const url = `${baseUrl.replace(/\/+$/, "")}/${path}`;

  // One log line per call (2026-11-12): which endpoint, which payment, how
  // it went, how long. Never the fields themselves — they carry the hash.
  const start = performance.now();
  const log = (extra: Record<string, unknown>) =>
    console.log(
      JSON.stringify({
        type: "payway",
        endpoint: path,
        tranId: fields.tran_id ?? null,
        ms: Math.round(performance.now() - start),
        ...extra,
      }),
    );

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      body: form,
    });
  } catch {
    log({ error: "unreachable" });
    throw new PaywayError(`PayWay ${path} was unreachable`, "transport");
  }

  if (
    acceptCheckoutRedirect &&
    res.ok &&
    res.redirected &&
    isPaywayPage(res.url)
  ) {
    // The page's HTML is never read — release it rather than leave the
    // connection holding an unconsumed body.
    await res.body?.cancel().catch(() => {});
    log({ http: res.status, redirect: true });
    return { ...decodeCheckoutPayload(res.url), checkout_qr_url: res.url };
  }

  const text = await res.text();
  try {
    const body = JSON.parse(text) as Record<string, unknown>;
    // PayWay's own result code (`status.code`, "00" = success) alongside
    // the HTTP status.
    const status = body.status as { code?: unknown } | undefined;
    log({ http: res.status, code: status?.code ?? null });
    return body;
  } catch {
    log({ http: res.status, error: "non-json" });
    // PayWay answers a gateway timeout with an HTML error page rather than
    // JSON, so a parse failure here is a real, seen-in-production case, not a
    // defensive branch.
    throw new PaywayError(
      `PayWay ${path} returned a non-JSON response (HTTP ${res.status})`,
      String(res.status),
    );
  }
}

/**
 * Where ABA sends the payer back to once they have paid in the ABA app.
 *
 * PayWay calls this `return_deeplink` and documents it as mandatory for
 * mobile integration. It is base64 of `{ios_scheme, android_scheme}` — the
 * field is shaped for native apps with a scheme each, but a Telegram Mini App
 * is one destination on both platforms, so both carry the same `tg://` link.
 *
 * `tg://` rather than `https://t.me/…`: a custom scheme goes straight to the
 * installed Telegram app, where a universal link can bounce through a browser
 * first. ABA's own hand-off is `abamobilebank://`, so their app is plainly
 * able to fire a scheme.
 *
 * With a Mini App short name this reopens the Mini App itself; without one the
 * best available destination is the bot chat, and the customer taps the menu
 * button to come back in. Returns undefined when no bot is configured at all —
 * the payment still works, the customer just lands nowhere in particular, so
 * this must never throw the way `paywayConfig` does.
 */
export function buildReturnDeeplink(): string | undefined {
  const bot = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME;
  if (!bot) return undefined;

  const shortName = process.env.NEXT_PUBLIC_TELEGRAM_MINI_APP_SHORT_NAME;
  const scheme = shortName
    ? `tg://resolve?domain=${bot}&appname=${shortName}`
    : `tg://resolve?domain=${bot}`;

  return Buffer.from(
    JSON.stringify({ ios_scheme: scheme, android_scheme: scheme }),
  ).toString("base64");
}

export type CreateTransactionInput = {
  tranId: string;
  amount: number;
  paymentOption: "abapay_khqr" | "abapay_khqr_deeplink" | "cards";
  continueSuccessUrl: string;
  cancelUrl: string;
  lifetimeMinutes: number;
  firstname?: string;
  email?: string;
};

/**
 * How PayWay should present the checkout for a payment option (2026-11-10).
 *
 * `abapay_khqr_deeplink` is the phone path: the Mini App opens the ABA app
 * itself (with ABA's QR sheet, 2026-11-12), so it needs
 * `abapay_deeplink` back as JSON — which `hosted_view` answers with (sandbox,
 * 2026-11-10). Everything else is the desktop path: ABA's own popup, opened
 * by tranId, which needs `popup`.
 */
export function viewTypeFor(
  paymentOption: CreateTransactionInput["paymentOption"],
): "hosted_view" | "popup" {
  return paymentOption === "abapay_khqr_deeplink" ? "hosted_view" : "popup";
}

export type CreateTransactionResult = {
  statusCode: string;
  message: string;
  qrString?: string;
  checkoutQrUrl?: string;
  abapayDeeplink?: string;
};

export async function createTransaction(
  input: CreateTransactionInput,
): Promise<CreateTransactionResult> {
  const config = paywayConfig();

  // Built once as strings, hashed from this record, and posted as this record —
  // the hash and the payload cannot drift apart.
  const fields: Record<string, string> = {
    req_time: formatReqTime(),
    merchant_id: config.merchantId,
    tran_id: input.tranId,
    amount: input.amount.toFixed(2),
    payment_option: input.paymentOption,
    // PayWay expects the push-back URL base64-encoded. Carries the callback
    // secret (see `pushBackUrl`) — ABA posts to it, never shows it to anyone.
    return_url: Buffer.from(
      pushBackUrl(config.returnUrl, config.callbackSecret),
    ).toString("base64"),
    cancel_url: input.cancelUrl,
    continue_success_url: input.continueSuccessUrl,
    // Hashed in this same record (CREATE_TRANSACTION_HASH_ORDER already lists
    // `return_deeplink` between continue_success_url and currency), so an
    // unconfigured deployment hashes the empty string exactly as it did
    // before this field was ever sent.
    return_deeplink: buildReturnDeeplink() ?? "",
    currency: "USD",
    type: "purchase",
    lifetime: String(input.lifetimeMinutes),
    view_type: viewTypeFor(input.paymentOption),
    firstname: input.firstname ?? "",
    email: input.email ?? "",
    skip_success_page: "1",
  };

  fields.hash = hashFields(
    fields,
    CREATE_TRANSACTION_HASH_ORDER,
    config.apiKey,
  );

  const body = await postForm("purchase", fields, config.baseUrl, {
    acceptCheckoutRedirect: true,
  });

  const status = (body.status ?? {}) as { code?: string; message?: string };

  if (status.code && status.code !== "00" && status.code !== "0") {
    // A parsed JSON body with an explicit non-OK code is ABA on record
    // refusing the request — the one case a caller can treat as final.
    throw new PaywayError(
      status.message ?? "PayWay rejected the transaction",
      status.code,
      true,
    );
  }

  return {
    statusCode: status.code ?? "0",
    message: status.message ?? "",
    qrString: body.qr_string as string | undefined,
    checkoutQrUrl: body.checkout_qr_url as string | undefined,
    abapayDeeplink: body.abapay_deeplink as string | undefined,
  };
}

export type PaywayCheckResult = {
  paymentStatusCode: number | null;
  apv?: string;
  total?: number;
  raw: unknown;
};

export async function checkTransaction(
  tranId: string,
): Promise<PaywayCheckResult> {
  const config = paywayConfig();
  const fields: Record<string, string> = {
    req_time: formatReqTime(),
    merchant_id: config.merchantId,
    tran_id: tranId,
  };
  fields.hash = hashFields(fields, CHECK_TRANSACTION_HASH_ORDER, config.apiKey);

  const body = await postForm("check-transaction-2", fields, config.baseUrl);
  const data = (body.data ?? {}) as Record<string, unknown>;

  // PayWay has shipped this figure under several names across their API
  // versions — the reference's own response type declares `total`, `amount`
  // and `totalAmount` (payway.interface.ts:259-261) without committing to one.
  //
  // `total_amount` is the name check-transaction-2 ACTUALLY returns, verified
  // against a live approved sandbox payment. Its absence here was not
  // cosmetic: `total` came back undefined, `amountsAgree` treats an absent
  // amount as disagreement, and so every paid booking was refused settlement
  // and sat `pending` while the Mini App polled its QR screen forever. Any
  // name added here must be a *total*, never a partial — `refund_amount` and
  // `discount_amount` ride along in the same object and must never be read as
  // what was paid.
  //
  // Taking the first present name keeps the strictness that matters: if none
  // is reported, this stays undefined and `amountsAgree` refuses to settle.
  const reportedAmount =
    data.total_amount ??
    data.total ??
    data.amount ??
    data.totalAmount ??
    data.payment_amount;

  const code = data.payment_status_code;
  return {
    paymentStatusCode: typeof code === "number" ? code : null,
    apv: data.apv as string | undefined,
    total: reportedAmount != null ? Number(reportedAmount) : undefined,
    raw: body,
  };
}

export async function getTransactionDetail(tranId: string): Promise<unknown> {
  const config = paywayConfig();
  const fields: Record<string, string> = {
    req_time: formatReqTime(),
    merchant_id: config.merchantId,
    tran_id: tranId,
  };
  fields.hash = hashFields(fields, CHECK_TRANSACTION_HASH_ORDER, config.apiKey);

  const body = await postForm("transaction-detail", fields, config.baseUrl);
  return (body as { data?: unknown }).data ?? null;
}
