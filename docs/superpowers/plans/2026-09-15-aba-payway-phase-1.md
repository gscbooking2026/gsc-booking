# ABA PayWay Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a Mini App customer buy a credit package with ABA PayWay and have the credits land in their ledger exactly once, whether the confirmation arrives by webhook, by poll, or by both at the same time.

**Architecture:** A pure protocol client (`lib/payments/payway.ts`) knows how to talk to ABA and nothing else. A single idempotent `settlePayment(tranId)` in `lib/core/payments.ts` is the only code that moves money; it never trusts its caller, always re-checking status with ABA directly. Both the public webhook and the customer's poll call it, and a conditional-update claim decides the winner when they race.

**Tech Stack:** Next.js 16 route handlers, Prisma 6 / Postgres, Zod 4, vitest (node env), native `fetch` / `FormData` / `node:crypto`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-09-15-aba-payway-design.md`

## Global Constraints

- **No new dependencies.** Node 20+ / Next 16 supply `fetch`, `FormData`, `node:crypto`. The repo has `date-fns`, **not** `dayjs` — do not import `dayjs`, and do not add `axios` or `form-data`.
- **`req_time` format is `YYYYMMDDHHmmss`, zero-padded, in UTC** — exactly 14 characters. Never `YYYYMMDDHms`.
- **Hash the exact strings you send.** Build outgoing fields once as `Record<string, string>`, hash that record's values, post that same record.
- **`settlePayment` is the only function that writes `Payment.status = "confirmed"` or a top-up ledger row.** No route handler writes either directly.
- **`ABA_PAYWAY_API_KEY` is the HMAC secret.** Never logged, never returned to a client, never placed in a `NEXT_PUBLIC_*` var.
- **Credits granted come from `Payment.creditsGranted`** (snapshotted at checkout), never from `CreditPackage.credits` re-read at settlement.
- **Money mutations run inside one `prisma.$transaction`** so the balance can never move without its ledger row.
- **Migration naming:** `prisma/migrations/YYYYMMDDHHmmss_<snake_case_name>/migration.sql`, matching the existing series.
- Test files sit beside their subject as `<name>.test.ts` (per `lib/core/refund-policy.test.ts`), run with `pnpm test`.

---

### Task 1: Schema — make `payments` able to hold a top-up

**Files:**
- Modify: `prisma/schema.prisma` (the `Payment` model, currently at lines 555-578)
- Create: `prisma/migrations/20260915100000_aba_payway_payments/migration.sql`

**Interfaces:**
- Consumes: nothing.
- Produces: `Payment` with `bookingId: bigint | null`, `creditPackageId: bigint | null`, `creditsGranted: Decimal | null`, `tranId: string` (unique), `abaApv: string | null`, `abaStatusCode: number | null`, `attributes: Json | null`, `expiresAt: Date | null`. `CreditPackage` gains a `payments: Payment[]` back-relation.

Nothing in the repo writes `Payment` rows today (a grep for `.payment.create` returns nothing), so widening this table breaks no existing caller. The only reader is `lib/core/reports.ts:94`, which starts returning real rows once this feature ships — that is intended, not a regression.

- [ ] **Step 1: Edit the `Payment` model in `prisma/schema.prisma`**

Change `bookingId` to optional and add the new columns:

```prisma
model Payment {
  id               BigInt        @id @default(autoincrement())
  uuid             String        @unique @default(uuid()) @db.Uuid
  customerId       BigInt        @map("customer_id")
  customer         Customer      @relation(fields: [customerId], references: [id])
  bookingId        BigInt?       @map("booking_id")
  booking          Booking?      @relation(fields: [bookingId], references: [id])
  paymentMethodId  BigInt        @map("payment_method_id")
  paymentMethod    PaymentMethod @relation(fields: [paymentMethodId], references: [id])
  creditPackageId  BigInt?        @map("credit_package_id")
  creditPackage    CreditPackage? @relation(fields: [creditPackageId], references: [id])
  creditsGranted   Decimal?      @map("credits_granted") @db.Decimal(8, 2)
  purpose          String        @db.VarChar(255)
  courtTotal       Decimal       @map("court_total") @db.Decimal(8, 2)
  discountTotal    Decimal?      @map("discount_total") @db.Decimal(8, 2)
  amount           Decimal       @db.Decimal(8, 2)
  abaPaymentMethod String?       @map("aba_payment_method") @db.VarChar(255)
  tranId           String        @unique @map("tran_id") @db.VarChar(20)
  abaApv           String?       @map("aba_apv") @db.VarChar(255)
  abaStatusCode    Int?          @map("aba_status_code")
  attributes       Json?
  expiresAt        DateTime?     @map("expires_at")
  status           String        @db.VarChar(255)
  createdBy        BigInt?       @map("created_by")
  updatedBy        BigInt?       @map("updated_by")
  createdAt        DateTime?     @default(now()) @map("created_at")
  updatedAt        DateTime?     @updatedAt @map("updated_at")

  creditHistoryLogs CreditHistoryLog[]

  @@map("payments")
}
```

`courtTotal` stays non-null because existing rows would otherwise need a default; a top-up writes `0` into it. Note that in the comment block above the model.

- [ ] **Step 2: Add the back-relation to `CreditPackage`**

Prisma requires both sides. In the `CreditPackage` model, add before the closing brace:

```prisma
  payments Payment[]
```

- [ ] **Step 3: Write the migration SQL**

Create `prisma/migrations/20260915100000_aba_payway_payments/migration.sql`:

```sql
-- A top-up buys credits, not a court, so a payment no longer requires a booking.
ALTER TABLE "payments" ALTER COLUMN "booking_id" DROP NOT NULL;

ALTER TABLE "payments"
  ADD COLUMN "credit_package_id" BIGINT,
  ADD COLUMN "credits_granted" DECIMAL(8,2),
  ADD COLUMN "tran_id" VARCHAR(20),
  ADD COLUMN "aba_apv" VARCHAR(255),
  ADD COLUMN "aba_status_code" INTEGER,
  ADD COLUMN "attributes" JSONB,
  ADD COLUMN "expires_at" TIMESTAMP(3);

-- The table has never held a row (nothing in the app writes payments yet), so
-- tran_id can go straight to NOT NULL with no backfill.
ALTER TABLE "payments" ALTER COLUMN "tran_id" SET NOT NULL;

CREATE UNIQUE INDEX "payments_tran_id_key" ON "payments"("tran_id");

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_credit_package_id_fkey"
  FOREIGN KEY ("credit_package_id") REFERENCES "credit_packages"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
```

- [ ] **Step 4: Apply the migration and regenerate the client**

Run: `pnpm prisma migrate dev --name aba_payway_payments`

Expected: Prisma reports the migration applied and the client regenerated. If it instead offers to *create* a migration, the directory name or SQL is malformed — fix rather than letting Prisma generate its own.

If it warns that the table is not empty, **stop**: the `SET NOT NULL` assumption in Step 3 is wrong for this database and `tran_id` needs a backfill first.

- [ ] **Step 5: Verify the schema typechecks**

Run: `pnpm exec tsc --noEmit`

Expected: PASS. A failure here means an existing caller relied on `bookingId` being non-null — find it and report it before continuing; the spec assumed there are none.

- [ ] **Step 6: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20260915100000_aba_payway_payments
git commit -m "feat(payments): widen payments table for ABA top-ups"
```

---

### Task 2: PayWay pure helpers — time, hash, status, reference

**Files:**
- Create: `lib/payments/payway.ts`
- Test: `lib/payments/payway.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `formatReqTime(now?: Date): string` — 14-char UTC `YYYYMMDDHHmmss`
  - `hashFields(fields: Record<string, string>, order: readonly string[], apiKey: string): string` — base64 HMAC-SHA512
  - `CREATE_TRANSACTION_HASH_ORDER: readonly string[]` — the 20 purchase fields
  - `CHECK_TRANSACTION_HASH_ORDER: readonly string[]` — `["req_time", "merchant_id", "tran_id"]`, used by both `check-transaction-2` and `transaction-detail` in Task 3
  - `mapStatusCode(code: number | null | undefined): { status: PaywayStatus; isApproved: boolean }`
  - `type PaywayStatus = "approved" | "created" | "pending" | "declined" | "refunded" | "cancelled" | "wrong-hash" | "not-found" | "error"`
  - `generateTranId(prefix: "TP" | "BK", now?: Date): string`

Everything here is pure — no network, no env, no Prisma — which is what makes it the part worth unit-testing. Task 3 adds the network layer on top.

- [ ] **Step 1: Write the failing test**

Create `lib/payments/payway.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  CREATE_TRANSACTION_HASH_ORDER,
  formatReqTime,
  generateTranId,
  hashFields,
  mapStatusCode,
} from "./payway";

describe("formatReqTime", () => {
  it("zero-pads every component to a fixed 14 characters", () => {
    // The reference used dayjs "YYYYMMDDHms", where H/m/s are UNPADDED — this
    // instant rendered as "20260915953" (11 chars) instead of 14, producing a
    // hash PayWay could not reproduce. Single-digit values are the whole point
    // of this test.
    expect(formatReqTime(new Date("2026-09-15T09:05:03.000Z"))).toBe("20260915090503");
  });

  it("formats a double-digit instant identically", () => {
    expect(formatReqTime(new Date("2026-12-31T23:59:59.000Z"))).toBe("20261231235959");
  });

  it("reads the clock in UTC, not the server's local zone", () => {
    // PayWay documents req_time as UTC. A server in Asia/Phnom_Penh (UTC+7)
    // using local getters would send a timestamp 7 hours ahead and fall outside
    // PayWay's accepted window.
    expect(formatReqTime(new Date("2026-09-15T00:30:00.000Z"))).toBe("20260915003000");
  });
});

describe("hashFields", () => {
  const apiKey = "test-api-key";

  it("concatenates values in the given order and returns base64 HMAC-SHA512", () => {
    // A fixed external vector, not a self-comparison: HMAC-SHA512("123",
    // "test-api-key") base64-encoded. If the concatenation or the digest
    // encoding ever changes, this fails — which is the point, since PayWay
    // recomputes the same value on their side.
    expect(hashFields({ b: "2", a: "1", c: "3" }, ["a", "b", "c"], apiKey)).toBe(
      "muFbDJBzm2czzmeMsY3zEeTlfEVo+VfjH2lL9XqE4tx5J47OV5X6+dmeeJSXL3W8E6QtoB3yBrLet009hqkIdg==",
    );
  });

  it("reads values in the order given, not the object's key order", () => {
    // The record above is authored { b, a, c } on purpose — iteration order of
    // the object must not leak into the hash.
    expect(hashFields({ b: "2", a: "1", c: "3" }, ["a", "b", "c"], apiKey)).toBe(
      hashFields({ a: "1", b: "2", c: "3" }, ["a", "b", "c"], apiKey),
    );
  });

  it("is order-sensitive — the field order IS the protocol", () => {
    const fields = { a: "1", b: "2" };
    expect(hashFields(fields, ["a", "b"], apiKey)).not.toBe(
      hashFields(fields, ["b", "a"], apiKey),
    );
  });

  it("treats a missing field as an empty string rather than 'undefined'", () => {
    // PayWay concatenates absent optional fields as nothing at all. Letting
    // JS stringify undefined would inject the literal text "undefined".
    expect(hashFields({ a: "1" }, ["a", "missing"], apiKey)).toBe(
      hashFields({ a: "1", missing: "" }, ["a", "missing"], apiKey),
    );
  });

  it("puts amount in the documented fourth position", () => {
    expect(CREATE_TRANSACTION_HASH_ORDER.slice(0, 4)).toEqual([
      "req_time",
      "merchant_id",
      "tran_id",
      "amount",
    ]);
  });

  it("covers every field PayWay includes in the create-transaction hash", () => {
    expect(CREATE_TRANSACTION_HASH_ORDER).toEqual([
      "req_time", "merchant_id", "tran_id", "amount", "items", "ctid",
      "firstname", "lastname", "email", "phone", "type", "payment_option",
      "return_url", "cancel_url", "continue_success_url", "return_deeplink",
      "currency", "custom_fields", "return_params", "lifetime",
    ]);
  });
});

describe("mapStatusCode", () => {
  it("treats only 0 as approved", () => {
    expect(mapStatusCode(0)).toEqual({ status: "approved", isApproved: true });
  });

  it("maps 1 to created rather than falling through to an error", () => {
    // The reference has no case for 1, so a just-created transaction reported
    // "Error" — which reads as a failed payment to anything checking status.
    expect(mapStatusCode(1)).toEqual({ status: "created", isApproved: false });
  });

  it("maps 7 to cancelled rather than falling through to an error", () => {
    // The reference's case 7 has no `break`, so it fell into `default`.
    expect(mapStatusCode(7)).toEqual({ status: "cancelled", isApproved: false });
  });

  it("maps the remaining documented codes", () => {
    expect(mapStatusCode(2).status).toBe("pending");
    expect(mapStatusCode(3).status).toBe("declined");
    expect(mapStatusCode(4).status).toBe("refunded");
    expect(mapStatusCode(5).status).toBe("wrong-hash");
    expect(mapStatusCode(6).status).toBe("not-found");
  });

  it("never reports approved for an unknown, null or undefined code", () => {
    for (const code of [11, 99, -1, null, undefined]) {
      expect(mapStatusCode(code).isApproved).toBe(false);
    }
  });
});

describe("generateTranId", () => {
  it("fits PayWay's 20-character tran_id cap", () => {
    expect(generateTranId("TP").length).toBeLessThanOrEqual(20);
  });

  it("uses the prefix and a YYMMDD stamp", () => {
    expect(generateTranId("TP", new Date("2026-09-15T00:00:00.000Z"))).toMatch(
      /^TP-260915-[0-9A-Z]{8}$/,
    );
  });

  it("leaves room for the phase-2 booking prefix at the same length", () => {
    expect(generateTranId("BK", new Date("2026-09-15T00:00:00.000Z"))).toMatch(
      /^BK-260915-[0-9A-Z]{8}$/,
    );
  });

  it("does not repeat across many calls", () => {
    const ids = new Set(Array.from({ length: 1000 }, () => generateTranId("TP")));
    expect(ids.size).toBe(1000);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm test lib/payments/payway.test.ts`

Expected: FAIL — `Failed to resolve import "./payway"`.

- [ ] **Step 3: Write the implementation**

Create `lib/payments/payway.ts`:

```ts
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
  "req_time", "merchant_id", "tran_id", "amount", "items", "ctid",
  "firstname", "lastname", "email", "phone", "type", "payment_option",
  "return_url", "cancel_url", "continue_success_url", "return_deeplink",
  "currency", "custom_fields", "return_params", "lifetime",
] as const;

/** check-transaction-2 and transaction-detail hash only these three. */
export const CHECK_TRANSACTION_HASH_ORDER = [
  "req_time", "merchant_id", "tran_id",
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
  | "approved" | "created" | "pending" | "declined"
  | "refunded" | "cancelled" | "wrong-hash" | "not-found" | "error";

/**
 * PayWay's payment_status_code, per their documented table.
 *
 * `isApproved` is deliberately a separate boolean rather than a
 * `status === "approved"` check at each call site: this is the single
 * predicate that decides whether money moves, and it should be impossible to
 * get subtly wrong by comparing against a misspelled string.
 */
export function mapStatusCode(
  code: number | null | undefined,
): { status: PaywayStatus; isApproved: boolean } {
  switch (code) {
    case 0: return { status: "approved", isApproved: true };
    case 1: return { status: "created", isApproved: false };
    case 2: return { status: "pending", isApproved: false };
    case 3: return { status: "declined", isApproved: false };
    case 4: return { status: "refunded", isApproved: false };
    case 5: return { status: "wrong-hash", isApproved: false };
    case 6: return { status: "not-found", isApproved: false };
    case 7: return { status: "cancelled", isApproved: false };
    default: return { status: "error", isApproved: false };
  }
}

const TRAN_ID_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * Our reference for a transaction — "TP-260915-K3F9QX2M", 18 characters,
 * inside PayWay's 20-character tran_id cap with room for the BK- prefix
 * phase 2 uses at the same length.
 *
 * Random rather than a running series like booking numbers: a payment
 * reference has no reason to be human-readable (staff see Payment.uuid and
 * the booking number), and randomness removes the read-highest-then-retry
 * collision loop `withBookingNo` needs instead of handling it.
 */
export function generateTranId(prefix: "TP" | "BK", now: Date = new Date()): string {
  const yymmdd = formatReqTime(now).slice(2, 8);
  const suffix = Array.from(
    { length: 8 },
    () => TRAN_ID_ALPHABET[randomInt(0, TRAN_ID_ALPHABET.length)],
  ).join("");
  return `${prefix}-${yymmdd}-${suffix}`;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm test lib/payments/payway.test.ts`

Expected: PASS, all cases.

- [ ] **Step 5: Commit**

```bash
git add lib/payments/payway.ts lib/payments/payway.test.ts
git commit -m "feat(payments): PayWay hashing, status mapping and reference generation"
```

---

### Task 3: PayWay network layer — purchase, check, detail

**Files:**
- Modify: `lib/payments/payway.ts` (append)
- Modify: `.env.example`

**Interfaces:**
- Consumes: `formatReqTime`, `hashFields`, `CREATE_TRANSACTION_HASH_ORDER`, `CHECK_TRANSACTION_HASH_ORDER` from Task 2.
- Produces:
  - `paywayConfig(): { baseUrl, merchantId, apiKey, returnUrl, continueSuccessUrl }`
  - `createTransaction(input: CreateTransactionInput): Promise<CreateTransactionResult>`
  - `checkTransaction(tranId: string): Promise<PaywayCheckResult>`
  - `getTransactionDetail(tranId: string): Promise<unknown>`
  - `class PaywayError extends Error { code?: string }`
  - `type CreateTransactionInput = { tranId, amount, paymentOption, continueSuccessUrl, cancelUrl, lifetimeMinutes, firstname?, email? }`
  - `type CreateTransactionResult = { statusCode: string; message: string; qrString?: string; checkoutQrUrl?: string; abapayDeeplink?: string }`
  - `type PaywayCheckResult = { paymentStatusCode: number | null; apv?: string; total?: number; raw: unknown }`

- [ ] **Step 1: Append the network layer to `lib/payments/payway.ts`**

```ts
/**
 * Thrown for anything that stops us getting a usable answer from PayWay —
 * transport failure, non-JSON body, or a non-zero status code on purchase.
 *
 * The reference returned a fabricated `{ status: { code: '504' } }` object on
 * transport failure, which callers then read as if it were a normal response;
 * an unreachable gateway silently became a "declined payment". Failures throw
 * here so a caller has to decide, and a half-created checkout never looks like
 * a real one.
 */
export class PaywayError extends Error {
  constructor(message: string, readonly code?: string) {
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
    .map(([key]) => `ABA_PAYWAY_${key.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`);

  if (missing.length > 0) {
    throw new PaywayError(`ABA PayWay is not configured: missing ${missing.join(", ")}`);
  }

  return config as PaywayConfig;
}

/** Posts a field record as multipart form-data and parses the JSON reply. */
async function postForm(path: string, fields: Record<string, string>, baseUrl: string) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);

  let res: Response;
  try {
    res = await fetch(new URL(path, baseUrl), { method: "POST", body: form });
  } catch {
    throw new PaywayError(`PayWay ${path} was unreachable`, "transport");
  }

  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    // PayWay answers a gateway timeout with an HTML error page rather than
    // JSON, so a parse failure here is a real, seen-in-production case, not a
    // defensive branch.
    throw new PaywayError(
      `PayWay ${path} returned a non-JSON response (HTTP ${res.status})`,
      String(res.status),
    );
  }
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
    // PayWay expects the push-back URL base64-encoded.
    return_url: Buffer.from(config.returnUrl).toString("base64"),
    cancel_url: input.cancelUrl,
    continue_success_url: input.continueSuccessUrl,
    currency: "USD",
    type: "purchase",
    lifetime: String(input.lifetimeMinutes),
    view_type: "popup",
    firstname: input.firstname ?? "",
    email: input.email ?? "",
  };

  fields.hash = hashFields(fields, CREATE_TRANSACTION_HASH_ORDER, config.apiKey);

  const body = await postForm("purchase", fields, config.baseUrl);
  const status = (body.status ?? {}) as { code?: string; message?: string };

  if (status.code && status.code !== "00" && status.code !== "0") {
    throw new PaywayError(status.message ?? "PayWay rejected the transaction", status.code);
  }

  return {
    statusCode: status.code ?? "0",
    message: status.message ?? "",
    qrString: body.qrString as string | undefined,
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

export async function checkTransaction(tranId: string): Promise<PaywayCheckResult> {
  const config = paywayConfig();
  const fields: Record<string, string> = {
    req_time: formatReqTime(),
    merchant_id: config.merchantId,
    tran_id: tranId,
  };
  fields.hash = hashFields(fields, CHECK_TRANSACTION_HASH_ORDER, config.apiKey);

  const body = await postForm("check-transaction-2", fields, config.baseUrl);
  const data = (body.data ?? {}) as Record<string, unknown>;

  // PayWay has shipped this figure under three different names across their API
  // versions — the reference's own response type declares all of `total`,
  // `amount` and `totalAmount` (payway.interface.ts:259-261) without committing
  // to one. Reading a single name would make the amount guard in settlePayment
  // reject every settlement the moment the sandbox uses a different one, which
  // fails closed but fails *always*. Taking the first present name keeps the
  // strictness that matters: if none of the three is reported, this stays
  // undefined and `amountsAgree` refuses to settle.
  const reportedAmount = data.total ?? data.amount ?? data.totalAmount;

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
```

- [ ] **Step 2: Add the env keys to `.env.example`**

Append, matching the commentary style the Telegram keys already use:

```
# ABA PayWay (sandbox or production — one credential set per deployment).
# From the PayWay merchant portal. ABA_PAYWAY_API_KEY is the HMAC-SHA512
# secret every request is signed with: never log it, never expose it to the
# client, never rename it to NEXT_PUBLIC_*.
ABA_PAYWAY_BASE_URL=
ABA_PAYWAY_MERCHANT_ID=
ABA_PAYWAY_API_KEY=

# Where PayWay pushes payment results. Must be publicly reachable in any
# deployed environment; sent to PayWay base64-encoded.
ABA_PAYWAY_RETURN_URL=

# Where the customer's browser lands after a successful payment.
ABA_PAYWAY_CONTINUE_SUCCESS_URL=
```

- [ ] **Step 3: Put the real sandbox credentials in `.env`**

`.env` currently has no `ABA_*` keys at all. Copy the five above into `.env` and fill them from the sandbox merchant account. For local development set:

```
ABA_PAYWAY_RETURN_URL=http://localhost:3000/api/payments/aba/callback
ABA_PAYWAY_CONTINUE_SUCCESS_URL=http://localhost:3000/mini-app
```

PayWay cannot reach `localhost`, so the webhook will not fire locally — that is expected and exactly why the poll path exists. Do not add a tunnel to make it work; Task 8's checklist covers the webhook against a deployed URL.

- [ ] **Step 4: Verify config validation fires on a missing key**

Run:

```bash
pnpm exec tsx -e "process.env.ABA_PAYWAY_BASE_URL=''; import('./lib/payments/payway.ts').then(m => { try { m.paywayConfig(); console.log('NO ERROR — WRONG'); } catch (e) { console.log('OK:', e.message); } })"
```

Expected: `OK: ABA PayWay is not configured: missing ...`

- [ ] **Step 5: Typecheck and run the existing tests**

Run: `pnpm exec tsc --noEmit && pnpm test`

Expected: both PASS. Task 2's tests still pass — nothing in this step changed the pure helpers.

- [ ] **Step 6: Commit**

```bash
git add lib/payments/payway.ts .env.example
git commit -m "feat(payments): PayWay purchase, check and detail calls"
```

`.env` is gitignored; it is not part of this commit.

---

### Task 4: `topUpCustomerCreditTx` — the ledger credit for a top-up

**Files:**
- Modify: `lib/core/customers.ts` (add after `refundCustomerCreditTx`, which ends around line 190)
- Test: `lib/core/customers.test.ts` (create)

**Interfaces:**
- Consumes: nothing.
- Produces: `topUpCustomerCreditTx(tx: Prisma.TransactionClient, customerId: bigint, amount: number, info: { action: string; paymentId?: bigint; internalNote?: string | null })` → the created `CreditHistoryLog` row.

`refundCustomerCreditTx` would move the money correctly, but it writes a refund-shaped ledger entry. `credit_history_logs` is append-only and is the source of truth for the customer-credit report, so labelling a purchase as a refund would make that report describe the business wrongly and could never be corrected by a later edit.

- [ ] **Step 1: Write the failing test**

Create `lib/core/customers.test.ts`. This tests the shape of the ledger write against a hand-rolled fake transaction client — there is no DB test harness in this repo, and this is the part worth pinning: that a top-up increments, records a positive amount, and attributes itself to the payment.

```ts
import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { topUpCustomerCreditTx } from "./customers";

/** Minimal stand-in for Prisma's transaction client — enough surface for the
 *  two calls topUpCustomerCreditTx makes, so the ledger write can be asserted
 *  without a database. */
function fakeTx(balanceAfter: number) {
  const created: unknown[] = [];
  const tx = {
    customer: {
      update: vi.fn().mockResolvedValue({}),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ creditBalance: balanceAfter }),
    },
    creditHistoryLog: {
      create: vi.fn().mockImplementation(({ data }) => {
        created.push(data);
        return Promise.resolve(data);
      }),
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, raw: tx, created };
}

describe("topUpCustomerCreditTx", () => {
  it("increments the balance by the purchased amount", async () => {
    const { tx, raw } = fakeTx(50);
    await topUpCustomerCreditTx(tx, 7n, 20, { action: "Top-up via ABA" });

    expect(raw.customer.update).toHaveBeenCalledWith({
      where: { id: 7n },
      data: { creditBalance: { increment: 20 } },
    });
  });

  it("records the amount positive — a purchase adds credit", async () => {
    const { tx, created } = fakeTx(50);
    await topUpCustomerCreditTx(tx, 7n, 20, { action: "Top-up via ABA" });

    expect((created[0] as { amount: number }).amount).toBe(20);
  });

  it("stamps balanceAfter from the post-update read, not from arithmetic", async () => {
    // The ledger's balanceAfter has to agree with what the customers row
    // actually holds, including any concurrent movement — reading it back is
    // the only way that stays true.
    const { tx, created } = fakeTx(70);
    await topUpCustomerCreditTx(tx, 7n, 20, { action: "Top-up via ABA" });

    expect((created[0] as { balanceAfter: number }).balanceAfter).toBe(70);
  });

  it("attributes the entry to the payment that funded it", async () => {
    const { tx, created } = fakeTx(70);
    await topUpCustomerCreditTx(tx, 7n, 20, {
      action: "Top-up via ABA",
      paymentId: 99n,
    });

    expect((created[0] as { paymentId?: bigint }).paymentId).toBe(99n);
  });

  it("writes the action verbatim so the ledger never calls a purchase a refund", async () => {
    const { tx, created } = fakeTx(70);
    await topUpCustomerCreditTx(tx, 7n, 20, { action: "Top-up via ABA" });

    expect((created[0] as { action: string }).action).toBe("Top-up via ABA");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm test lib/core/customers.test.ts`

Expected: FAIL — `topUpCustomerCreditTx is not a function` / not exported.

- [ ] **Step 3: Add the implementation to `lib/core/customers.ts`**

Insert directly after `refundCustomerCreditTx`:

```ts
/**
 * Credits a purchased top-up inside a caller-owned transaction — the third
 * sibling of `debitCustomerCreditTx` and `refundCustomerCreditTx`.
 *
 * Mechanically identical to the refund, and deliberately not merged with it:
 * `credit_history_logs` is append-only and is what the customer-credit report
 * reads, so a purchase recorded under a refund's action would misstate the
 * business permanently. The distinction is the ledger's whole job.
 *
 * Like the refund and unlike the debit there is no balance guard — adding
 * credit can never drive a balance negative, so there is no race to lose.
 */
export async function topUpCustomerCreditTx(
  tx: Prisma.TransactionClient,
  customerId: bigint,
  amount: number,
  info: { action: string; paymentId?: bigint; internalNote?: string | null },
) {
  await tx.customer.update({
    where: { id: customerId },
    data: { creditBalance: { increment: amount } },
  });

  const updated = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });

  return tx.creditHistoryLog.create({
    data: {
      customerId,
      paymentId: info.paymentId,
      amount,
      balanceAfter: updated.creditBalance,
      action: info.action,
      internalNote: info.internalNote ?? null,
    },
  });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm test lib/core/customers.test.ts`

Expected: PASS, all five cases.

- [ ] **Step 5: Commit**

```bash
git add lib/core/customers.ts lib/core/customers.test.ts
git commit -m "feat(credits): topUpCustomerCreditTx for ABA-funded top-ups"
```

---

### Task 5: `lib/core/payments.ts` — checkout and settlement

**Files:**
- Create: `lib/core/payments.ts`
- Test: `lib/core/payments.test.ts`

**Interfaces:**
- Consumes: `createTransaction`, `checkTransaction`, `getTransactionDetail`, `generateTranId`, `mapStatusCode`, `PaywayError` (Tasks 2-3); `topUpCustomerCreditTx` (Task 4).
- Produces:
  - `class PaymentError extends Error { status: number }`
  - `topupInputSchema` (Zod): `{ creditPackageId: string; paymentOption: "abapay_khqr" | "abapay_khqr_deeplink" }`
  - `createTopupPayment(input, customerId: bigint)` → `{ tranId, amount, credits, qrString?, checkoutQrUrl?, abapayDeeplink?, expiresAt }`
  - `settlePayment(tranId: string)` → `{ settled: boolean; reason: SettleReason; status: string }`
  - `type SettleReason = "settled" | "not-found" | "already-settled" | "amount-mismatch" | "not-approved"`
  - `getPaymentForCustomer(tranId: string, customerId: bigint)` → `Payment | null`
  - `claimableStatesFor(purpose: string): string[]`
  - `amountsAgree(reported: number | undefined, expected: number): boolean`
  - `expireStalePayments(): Promise<{ count: number }>`
  - `TOPUP_LIFETIME_MINUTES = 15`

- [ ] **Step 1: Write the failing test**

Create `lib/core/payments.test.ts`. The pure decision logic — which states a settlement may claim, and whether the amount agrees — is what gets pinned here; the DB and network paths are covered by Task 8's sandbox checklist.

```ts
import { describe, expect, it } from "vitest";
import { amountsAgree, claimableStatesFor } from "./payments";

describe("claimableStatesFor", () => {
  it("lets an expired top-up still settle", () => {
    // The customer's money left their account. Our 15-minute timer lapsing is
    // our problem, not theirs — they get the credits they paid for.
    expect(claimableStatesFor("topup")).toEqual(["pending", "expired"]);
  });

  it("refuses to settle an expired booking payment", () => {
    // The slots were released when the hold lapsed and may already belong to
    // someone else. Confirming now would double-book the court; this is a
    // refund conversation instead.
    expect(claimableStatesFor("booking")).toEqual(["pending"]);
  });

  it("never includes a terminal state for either purpose", () => {
    for (const purpose of ["topup", "booking"]) {
      expect(claimableStatesFor(purpose)).not.toContain("confirmed");
      expect(claimableStatesFor(purpose)).not.toContain("failed");
    }
  });

  it("falls back to the strict set for an unrecognised purpose", () => {
    expect(claimableStatesFor("something-new")).toEqual(["pending"]);
  });
});

describe("amountsAgree", () => {
  it("accepts an exact match", () => {
    expect(amountsAgree(20, 20)).toBe(true);
  });

  it("accepts a match that differs only by float representation", () => {
    expect(amountsAgree(20.1 + 0.2, 20.3)).toBe(true);
  });

  it("rejects any real difference, however small", () => {
    expect(amountsAgree(20, 20.01)).toBe(false);
  });

  it("rejects a missing reported amount rather than assuming agreement", () => {
    // An absent total from PayWay is unknown, not equal. Crediting on
    // "undefined == what we expected" is how you grant credits for a payment
    // that never happened.
    expect(amountsAgree(undefined, 20)).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm test lib/core/payments.test.ts`

Expected: FAIL — `Failed to resolve import "./payments"`.

- [ ] **Step 3: Write `lib/core/payments.ts`**

```ts
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { topUpCustomerCreditTx } from "@/lib/core/customers";
import {
  checkTransaction,
  createTransaction,
  generateTranId,
  getTransactionDetail,
  mapStatusCode,
} from "@/lib/payments/payway";

/** How long a top-up checkout stays payable. No court is being held, so this
 *  is only about not leaving pending rows around forever. */
export const TOPUP_LIFETIME_MINUTES = 15;

/** Carries an HTTP status so route handlers can map it without re-deciding —
 *  the same shape `BookingError` uses in lib/core/bookings.ts. */
export class PaymentError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "PaymentError";
  }
}

export const topupInputSchema = z.object({
  creditPackageId: z.string().min(1, "Credit package is required"),
  paymentOption: z.enum(["abapay_khqr", "abapay_khqr_deeplink"]),
});

export type TopupInput = z.infer<typeof topupInputSchema>;

/**
 * Which payment states a settlement is allowed to claim.
 *
 * An expired top-up stays claimable: the customer paid, and our timer lapsing
 * doesn't unmake that. An expired booking payment does not: its slots were
 * released on hold expiry and may already belong to someone else, so
 * confirming it would double-book a court.
 *
 * `confirmed` and `failed` are absent from both, which is what turns the
 * conditional update in `settlePayment` into a claim rather than an overwrite.
 */
export function claimableStatesFor(purpose: string): string[] {
  return purpose === "topup" ? ["pending", "expired"] : ["pending"];
}

/**
 * Whether PayWay's reported total matches what we asked for, to the cent.
 *
 * An absent total is treated as disagreement, never as a match — "we don't
 * know what was paid" must not credit anyone.
 */
export function amountsAgree(reported: number | undefined, expected: number): boolean {
  if (reported == null || Number.isNaN(reported)) return false;
  return Math.round(reported * 100) === Math.round(expected * 100);
}

/**
 * Opens an ABA checkout for a credit package.
 *
 * The Payment row is written before PayWay is called, so a transaction that
 * exists at ABA always has a local row the push-back can find. If PayWay then
 * fails, the row is marked failed rather than deleted — a reference we handed
 * out is never silently reused.
 */
export async function createTopupPayment(input: TopupInput, customerId: bigint) {
  const creditPackage = await prisma.creditPackage.findFirst({
    where: { id: BigInt(input.creditPackageId), isActive: true, deletedAt: null },
  });
  if (!creditPackage) throw new PaymentError("Credit package not found", 404);

  const khqr = await prisma.paymentMethod.findUnique({ where: { code: "khqr" } });
  if (!khqr) throw new PaymentError("KHQR payment method is not configured", 500);

  const amount = Number(creditPackage.price);
  const credits = Number(creditPackage.credits);
  const tranId = generateTranId("TP");
  const expiresAt = new Date(Date.now() + TOPUP_LIFETIME_MINUTES * 60_000);

  const payment = await prisma.payment.create({
    data: {
      customerId,
      bookingId: null,
      paymentMethodId: khqr.id,
      creditPackageId: creditPackage.id,
      // Snapshotted, never re-read at settlement: CreditPackage is
      // admin-editable, and money in flight is priced when it is agreed.
      creditsGranted: credits,
      purpose: "topup",
      courtTotal: 0,
      amount,
      abaPaymentMethod: input.paymentOption,
      tranId,
      expiresAt,
      status: "pending",
    },
  });

  const appUrl = process.env.ABA_PAYWAY_CONTINUE_SUCCESS_URL ?? "";

  try {
    const result = await createTransaction({
      tranId,
      amount,
      paymentOption: input.paymentOption,
      continueSuccessUrl: `${appUrl}?tranId=${tranId}`,
      cancelUrl: `${appUrl}?tranId=${tranId}&cancelled=1`,
      lifetimeMinutes: TOPUP_LIFETIME_MINUTES,
    });

    return {
      tranId,
      amount,
      credits,
      expiresAt,
      qrString: result.qrString,
      checkoutQrUrl: result.checkoutQrUrl,
      abapayDeeplink: result.abapayDeeplink,
    };
  } catch (e) {
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: "failed" },
    });
    throw new PaymentError(
      e instanceof Error ? e.message : "Could not open the ABA checkout",
      502,
    );
  }
}

export type SettleReason =
  | "settled" | "not-found" | "already-settled"
  | "amount-mismatch" | "not-approved";

/**
 * The only function that moves money for an ABA payment.
 *
 * Called by BOTH the push-back webhook and the customer's poll, which can
 * arrive at the same instant. Two properties make that safe:
 *
 *  1. It never trusts its caller. The tranId is the only input; the status,
 *     amount and approval code always come from an outbound call to ABA. A
 *     forged webhook therefore cannot credit anyone — ABA has to say approved.
 *
 *  2. The state transition is claimed, not checked-then-written. A read of
 *     `status === "pending"` followed by an update is a TOCTOU race that
 *     double-credits under exactly the conditions this design creates; the
 *     conditional updateMany below lets the database pick one winner, the same
 *     pattern debitCustomerCreditTx already uses for the balance guard.
 */
export async function settlePayment(tranId: string) {
  const payment = await prisma.payment.findUnique({ where: { tranId } });
  if (!payment) return { settled: false, reason: "not-found" as SettleReason, status: "unknown" };

  const claimable = claimableStatesFor(payment.purpose);
  if (!claimable.includes(payment.status)) {
    return { settled: false, reason: "already-settled" as SettleReason, status: payment.status };
  }

  const check = await checkTransaction(tranId);
  const mapped = mapStatusCode(check.paymentStatusCode);

  if (!mapped.isApproved) {
    // Declined and cancelled are final; pending and created are not, and must
    // stay claimable so a later poll can still settle them.
    if (mapped.status === "declined" || mapped.status === "cancelled") {
      await prisma.payment.updateMany({
        where: { id: payment.id, status: { in: claimable } },
        data: { status: "failed", abaStatusCode: check.paymentStatusCode },
      });
    }
    return { settled: false, reason: "not-approved" as SettleReason, status: mapped.status };
  }

  if (!amountsAgree(check.total, Number(payment.amount))) {
    // Never credit an amount we didn't ask for. The row is left unclaimed for
    // staff to reconcile against ABA by hand.
    console.error("[payway] amount mismatch — refusing to settle", {
      tranId,
      expected: Number(payment.amount),
      reported: check.total,
    });
    return { settled: false, reason: "amount-mismatch" as SettleReason, status: payment.status };
  }

  const detail = await getTransactionDetail(tranId);

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: claimable } },
      data: {
        status: "confirmed",
        abaApv: check.apv,
        abaStatusCode: check.paymentStatusCode,
        attributes: detail as never,
      },
    });

    // The loser of a webhook/poll race lands here, having written nothing.
    if (claimed.count === 0) {
      return { settled: false, reason: "already-settled" as SettleReason, status: "confirmed" };
    }

    if (payment.purpose === "topup") {
      await topUpCustomerCreditTx(tx, payment.customerId, Number(payment.creditsGranted), {
        action: "Top-up via ABA",
        paymentId: payment.id,
      });
    }

    return { settled: true, reason: "settled" as SettleReason, status: "confirmed" };
  });
}

/** Scoped by customer so a poll can never read someone else's payment. */
export function getPaymentForCustomer(tranId: string, customerId: bigint) {
  return prisma.payment.findFirst({ where: { tranId, customerId } });
}

/** Moves lapsed pending rows to expired. Called opportunistically on poll —
 *  a scheduled job is a later change, only if volume ever warrants it. */
export function expireStalePayments() {
  return prisma.payment.updateMany({
    where: { status: "pending", expiresAt: { lt: new Date() } },
    data: { status: "expired" },
  });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `pnpm test lib/core/payments.test.ts`

Expected: PASS, all eight cases.

- [ ] **Step 5: Typecheck**

Run: `pnpm exec tsc --noEmit`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/core/payments.ts lib/core/payments.test.ts
git commit -m "feat(payments): idempotent ABA settlement and top-up checkout"
```

---

### Task 6: Customer routes — packages, checkout, poll

**Files:**
- Create: `app/api/customer/credit-packages/route.ts`
- Create: `app/api/customer/topup/route.ts`
- Create: `app/api/customer/payments/[tranId]/route.ts`

**Interfaces:**
- Consumes: `requireCustomer` (`lib/auth/customer-auth.ts`); `createTopupPayment`, `getPaymentForCustomer`, `settlePayment`, `expireStalePayments`, `topupInputSchema`, `PaymentError` (Task 5).
- Produces: `GET /api/customer/credit-packages` → `{ creditPackages: [{ id, name, credits, price, badge }] }`; `POST /api/customer/topup` → `{ tranId, amount, credits, expiresAt, qrString?, checkoutQrUrl?, abapayDeeplink? }`; `GET /api/customer/payments/[tranId]` → `{ status, tranId, credits, amount }`.

- [ ] **Step 1: Create the credit-packages route**

`app/api/customer/credit-packages/route.ts`:

```ts
import { NextResponse } from "next/server";
import { map } from "lodash-es";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { listCreditPackages } from "@/lib/core/credit-packages";

/** The top-up bundles the Mini App offers. Admin-managed via
 *  /admin/settings/credit-packages; inactive and soft-deleted ones never
 *  reach a customer. */
export async function GET() {
  const { error } = await requireCustomer();
  if (error) return error;

  const creditPackages = await listCreditPackages();

  return NextResponse.json({
    creditPackages: map(
      creditPackages.filter((p) => p.isActive),
      (p) => ({
        id: p.id.toString(),
        name: p.name,
        credits: Number(p.credits),
        price: Number(p.price),
        badge: p.badge,
      }),
    ),
  });
}
```

- [ ] **Step 2: Create the top-up checkout route**

`app/api/customer/topup/route.ts`:

```ts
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
```

- [ ] **Step 3: Create the poll route**

`app/api/customer/payments/[tranId]/route.ts`:

```ts
import { NextResponse } from "next/server";
import { requireCustomer } from "@/lib/auth/customer-auth";
import {
  expireStalePayments,
  getPaymentForCustomer,
  settlePayment,
} from "@/lib/core/payments";

/**
 * The Mini App's payment poll — and the second of the two settlement paths.
 *
 * It does not merely report stored status: it calls settlePayment, which
 * re-checks with ABA and credits if approved. That is what keeps the flow
 * working when the push-back never arrives (a lost webhook, or local
 * development where PayWay cannot reach localhost at all).
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ tranId: string }> },
) {
  const { error, session } = await requireCustomer();
  if (error) return error;

  const { tranId } = await params;

  // 404 rather than 403 for someone else's payment: a 403 would confirm the
  // reference exists.
  const owned = await getPaymentForCustomer(tranId, BigInt(session.customerId));
  if (!owned) return NextResponse.json({ error: "Not found" }, { status: 404 });

  await expireStalePayments();
  await settlePayment(tranId);

  const payment = await getPaymentForCustomer(tranId, BigInt(session.customerId));

  return NextResponse.json({
    tranId,
    status: payment?.status ?? "unknown",
    credits: payment?.creditsGranted != null ? Number(payment.creditsGranted) : null,
    amount: payment ? Number(payment.amount) : null,
  });
}
```

- [ ] **Step 4: Typecheck and build**

Run: `pnpm exec tsc --noEmit && pnpm build`

Expected: both PASS. Next 16 types route `params` as a Promise — if the build complains about the signature, that is the cause.

- [ ] **Step 5: Commit**

```bash
git add app/api/customer/credit-packages app/api/customer/topup app/api/customer/payments
git commit -m "feat(payments): customer top-up checkout and poll routes"
```

---

### Task 7: The push-back webhook

**Files:**
- Create: `app/api/payments/aba/callback/route.ts`
- Modify: `docs/TODOS.md` (close the two ABA items)

**Interfaces:**
- Consumes: `settlePayment` (Task 5); `paywayConfig` (Task 3).
- Produces: `POST /api/payments/aba/callback` → always `200 OK` for anything processed, including a duplicate.

This route deliberately lives outside `/api/customer/` — ABA has no Telegram session and sends no `x-mini-app-request` header, so `requireCustomer` would reject every real callback.

**Sequencing note, and why this task is ordered last of the backend work:** the exact push-back hash formula is not knowable from the reference, which verifies nothing and therefore documents nothing about the payload's shape. Step 1 captures a real sandbox callback and Step 3 implements verification against what was actually observed. This is safe to do in this order only because `settlePayment` never trusts the callback body regardless — the poll path already carries the whole flow.

- [ ] **Step 1: Ship the route in observe-only mode and capture a real callback**

Create `app/api/payments/aba/callback/route.ts`:

```ts
import { NextResponse } from "next/server";
import { settlePayment } from "@/lib/core/payments";

export async function POST(req: Request) {
  const raw = await req.text();

  // TEMPORARY — removed in Step 3 once the payload shape is known. PayWay's
  // push-back format has varied across their API versions and the reference
  // implementation verifies nothing, so the field names and hash formula are
  // read off a real sandbox delivery rather than guessed.
  console.log("[payway] push-back received", raw);

  const fields = Object.fromEntries(new URLSearchParams(raw));
  const tranId = fields.tran_id;
  if (!tranId) return NextResponse.json({ error: "Missing tran_id" }, { status: 400 });

  await settlePayment(tranId);
  return NextResponse.json({ ok: true });
}
```

Deploy to an environment PayWay can reach, point `ABA_PAYWAY_RETURN_URL` at it, and run one sandbox payment. Record the logged body: the field names, and which fields the `hash` covers.

- [ ] **Step 2: Confirm what was captured**

Write the observed payload into this plan's Step 3 before implementing. If the delivery contains no hash field at all, say so explicitly and stop — that changes the security design and needs a decision, not a workaround. Re-checking with ABA (layer 2) would then be the only verification available, which is what the reference relies on.

- [ ] **Step 3: Replace with the verified implementation**

Using the field list observed in Step 1, replace the file:

```ts
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { settlePayment } from "@/lib/core/payments";
import { hashFields, paywayConfig } from "@/lib/payments/payway";

/**
 * ABA's push-back — the first of the two settlement paths, and the one that
 * works when the customer closes Telegram straight after paying.
 *
 * Public by necessity: ABA has no session with us. Two independent layers
 * stand in front of the money:
 *
 *  1. this signature check, and
 *  2. settlePayment re-asking ABA what actually happened, so even a request
 *     that passed step 1 cannot credit anyone ABA hasn't approved.
 *
 * Returns 200 for anything processed INCLUDING a duplicate, so ABA stops
 * retrying; non-2xx is reserved for a signature failure, which is the one
 * case where a retry might legitimately differ.
 */

// Filled in from the payload captured in Step 1 — the fields ABA's hash
// covers, in the order it concatenates them.
const PUSH_BACK_HASH_ORDER = ["tran_id", "apv", "status"] as const;

function signatureMatches(fields: Record<string, string>, apiKey: string): boolean {
  const given = fields.hash;
  if (!given) return false;

  const expected = hashFields(fields, PUSH_BACK_HASH_ORDER, apiKey);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  // timingSafeEqual throws on a length mismatch, so check length first — the
  // same shape verifyInitData uses in lib/auth/customer-auth.ts.
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  const raw = await req.text();
  const fields = Object.fromEntries(new URLSearchParams(raw));

  let apiKey: string;
  try {
    apiKey = paywayConfig().apiKey;
  } catch {
    // Misconfigured server: refuse rather than process an unverifiable callback.
    return NextResponse.json({ error: "Not configured" }, { status: 503 });
  }

  if (!signatureMatches(fields, apiKey)) {
    console.warn("[payway] push-back rejected: signature mismatch", {
      tranId: fields.tran_id,
    });
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  const tranId = fields.tran_id;
  if (!tranId) return NextResponse.json({ error: "Missing tran_id" }, { status: 400 });

  const result = await settlePayment(tranId);

  // A duplicate delivery lands on already-settled having written nothing —
  // still a 200, because retrying would not change the outcome.
  return NextResponse.json({ ok: true, reason: result.reason });
}
```

- [ ] **Step 4: Verify a forged callback is rejected**

With the dev server running:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/payments/aba/callback \
  -d "tran_id=TP-260915-FAKE0000&apv=123456&status=0&hash=obviously-wrong"
```

Expected: `400`. Confirm no `Payment` row changed and no `credit_history_logs` row was written.

- [ ] **Step 5: Close the two TODOS.md items**

Replace the "ABA PayWay webhook signature verification" and "ABA PayWay webhook idempotency" sections with a resolution note:

```markdown
### ~~ABA PayWay webhook signature verification~~ — done 2026-09-15

Implemented in `app/api/payments/aba/callback/route.ts`, plus a second,
independent layer: `settlePayment` re-checks every transaction with ABA before
moving money, so the callback body is never trusted even when its signature
verifies.

### ~~ABA PayWay webhook idempotency~~ — done 2026-09-15, differently than specified

This item asked for a unique constraint on `payments.aba_transaction_ref`,
catching a duplicate webhook as an insert conflict. That shape does not apply:
`tran_id` is generated by us at checkout and is unique from birth, so a retried
webhook finds the same row rather than colliding — there is no second insert to
reject.

The guarantee instead comes from a conditional-update claim in `settlePayment`
(`updateMany` where `status` is still claimable). This is strictly stronger: it
also covers the webhook-versus-poll race, which a unique constraint would not
have caught at all. See the design doc, section 4.
```

Then add the one item this work creates rather than closes:

```markdown
### ABA payment reconciliation view for staff

**What:** Surface `payments.attributes` (the ABA transaction-detail snapshot
captured at settlement) somewhere in the admin dashboard, alongside a filter for
rows stuck in `pending` past their `expires_at`.

**Why:** When a customer says "I paid and got nothing," staff currently have no
way to see what ABA reported without database access. The data is already being
stored — nothing surfaces it. The `amount-mismatch` path in `settlePayment`
deliberately leaves a row unsettled for a human to resolve, and right now no
human can see that it happened.

**Depends on:** nothing — the data exists as of the phase 1 ABA work.
```

- [ ] **Step 6: Commit**

```bash
git add app/api/payments/aba/callback docs/TODOS.md
git commit -m "feat(payments): verified ABA push-back webhook"
```

---

### Task 8: Mini App top-up UI

**Files:**
- Modify: `app/(mini-app)/_components/balance-card.tsx`
- Create: `app/(mini-app)/_components/topup-sheet.tsx`

**Interfaces:**
- Consumes: `customerFetcher`, `customerPost` (`app/(mini-app)/_lib/api.ts`); the three routes from Task 6.
- Produces: `<TopUpSheet open onClose onSettled />`.

- [ ] **Step 1: Create the top-up sheet**

`app/(mini-app)/_components/topup-sheet.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { customerFetcher, customerPost } from "../_lib/api";

type CreditPackage = {
  id: string;
  name: string;
  credits: number;
  price: number;
  badge: string | null;
};

type Checkout = {
  tranId: string;
  amount: number;
  credits: number;
  checkoutQrUrl?: string;
  abapayDeeplink?: string;
};

/** How often the Mini App asks whether the payment landed. The webhook is the
 *  primary path; this is the one that works when the customer is still looking
 *  at the screen, and the only one that works in local development where
 *  PayWay cannot reach localhost. */
const POLL_INTERVAL_MS = 3000;

export function TopUpSheet({
  open,
  onClose,
  onSettled,
}: {
  open: boolean;
  onClose: () => void;
  onSettled: () => void;
}) {
  const { data } = useSWR<{ creditPackages: CreditPackage[] }>(
    open ? "/api/customer/credit-packages" : null,
    customerFetcher,
  );
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Poll only while a checkout is open. Cleared on unmount so a closed sheet
  // never keeps hitting the API.
  useEffect(() => {
    if (!checkout) return;
    const timer = setInterval(async () => {
      try {
        const res = await customerFetcher<{ status: string; credits: number | null }>(
          `/api/customer/payments/${checkout.tranId}`,
        );
        if (res.status === "confirmed") {
          clearInterval(timer);
          toast.success(`$${res.credits?.toFixed(2)} in credits added`);
          setCheckout(null);
          onSettled();
          onClose();
        } else if (res.status === "failed" || res.status === "expired") {
          clearInterval(timer);
          toast.error("That payment didn't go through. Try again?");
          setCheckout(null);
        }
      } catch {
        // A dropped poll is not a failed payment — keep polling.
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [checkout, onClose, onSettled]);

  if (!open) return null;

  async function startCheckout(pkg: CreditPackage) {
    setSubmitting(true);
    try {
      const result = await customerPost<Checkout>("/api/customer/topup", {
        creditPackageId: pkg.id,
        paymentOption: "abapay_khqr",
      });
      setCheckout(result);
      if (result.abapayDeeplink) window.location.href = result.abapayDeeplink;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not start the payment");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={onClose}>
      <div
        className="card-shadow-lg max-h-[85vh] w-full overflow-y-auto rounded-t-3xl bg-white p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="text-[11px] font-bold uppercase tracking-wide opacity-60">
          {checkout ? "Scan to pay" : "Top up credits"}
        </p>

        {checkout ? (
          <div className="mt-4 flex flex-col items-center gap-3">
            {checkout.checkoutQrUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={checkout.checkoutQrUrl} alt="ABA KHQR code" className="h-56 w-56" />
            ) : null}
            <p className="text-center text-sm opacity-70">
              Pay ${checkout.amount.toFixed(2)} with any KHQR-enabled bank app.
              This screen updates by itself once ABA confirms.
            </p>
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-2">
            {(data?.creditPackages ?? []).map((pkg) => (
              <button
                key={pkg.id}
                disabled={submitting}
                onClick={() => startCheckout(pkg)}
                className="flex items-center justify-between rounded-2xl border border-black/10 p-4 text-left disabled:opacity-50"
              >
                <span>
                  <span className="block text-sm font-bold">{pkg.name}</span>
                  <span className="block text-xs opacity-60">
                    ${pkg.credits.toFixed(2)} in credits
                  </span>
                </span>
                <span className="text-sm font-bold">${pkg.price.toFixed(2)}</span>
              </button>
            ))}
          </div>
        )}

        <button
          onClick={onClose}
          className="mt-4 w-full rounded-full border border-black/10 py-2 text-[11px] font-bold uppercase tracking-wide"
        >
          Close
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Wire it into the balance card**

Replace the toast in `app/(mini-app)/_components/balance-card.tsx`:

```tsx
"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { TopUpSheet } from "./topup-sheet";

/** The brand card: the one solid-gradient fill on My Bookings, with the
 *  balance as its hero number in the display face. Lives here, not Home —
 *  the mockup's screen 01 has no balance card at all. */
export function BalanceCard({ balance }: { balance: number }) {
  const [open, setOpen] = useState(false);
  const { mutate } = useSWRConfig();

  return (
    <div className="brand-gradient-bg card-shadow-lg mx-5 rounded-3xl p-5 text-white">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wide opacity-80">
            Credit balance
          </p>
          <p className="mt-1 text-[34px] leading-none" style={{ fontFamily: "var(--font-display)" }}>
            ${balance.toFixed(2)}
          </p>
        </div>
        <button
          onClick={() => setOpen(true)}
          className="shrink-0 rounded-full border border-white/40 bg-white/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide"
        >
          Top up
        </button>
      </div>

      <TopUpSheet
        open={open}
        onClose={() => setOpen(false)}
        // The balance on screen came from /api/customer/me; revalidate it so
        // the hero number reflects the credits that just landed.
        onSettled={() => mutate("/api/customer/me")}
      />
    </div>
  );
}
```

- [ ] **Step 3: Typecheck, lint and build**

Run: `pnpm exec tsc --noEmit && pnpm lint && pnpm build`

Expected: all PASS.

- [ ] **Step 4: Commit**

```bash
git add "app/(mini-app)/_components/balance-card.tsx" "app/(mini-app)/_components/topup-sheet.tsx"
git commit -m "feat(mini-app): ABA top-up sheet on the balance card"
```

---

### Task 9: Sandbox verification

**Files:**
- Modify: `docs/RUNNING.md` (add an ABA sandbox section)

**Interfaces:**
- Consumes: everything above.
- Produces: a recorded pass/fail for each scenario.

The automated tests cover the pure logic only — this repo has no DB test harness and this plan does not add one, so the network-and-database paths are verified here by hand rather than claimed as tested.

- [ ] **Step 1: Run the full automated suite**

Run: `pnpm test && pnpm exec tsc --noEmit && pnpm lint && pnpm build`

Expected: all PASS. Do not proceed past a failure.

- [ ] **Step 2: Work the scenario list against sandbox**

Record the result of each. Every one of these is a path that moves, or declines to move, real money:

| # | Scenario | How | Expected |
|---|---|---|---|
| 1 | Happy path | Buy a package, pay in sandbox | `payments.status = confirmed`, one `credit_history_logs` row, `customers.credit_balance` up by exactly `credits_granted` |
| 2 | Poll-only | Point `ABA_PAYWAY_RETURN_URL` at an unroutable host, pay | Still settles via poll, one ledger row |
| 3 | Webhook-only | Pay, close the Mini App immediately | Still settles via push-back, one ledger row |
| 4 | The race | Pay while polling, with the webhook reachable | Exactly **one** ledger row. This is the case the whole design exists for |
| 5 | Duplicate delivery | Replay the captured callback body | `200 OK`, no second ledger row, balance unchanged |
| 6 | Declined | Decline in sandbox | `status = failed`, no ledger row |
| 7 | Expired | Open a checkout, wait past 15 min, poll | `status = expired`; a later approval still settles (top-up rule) |
| 8 | Forged callback | The `curl` from Task 7 Step 4 | `400`, nothing written |
| 9 | Amount mismatch | Edit the package price mid-checkout, then pay | Refuses to settle, logs the mismatch, **no** ledger row |

Scenario 9 is the one to run deliberately rather than skip: it is the only check standing between an admin's mid-flight edit and a wrong credit grant, and it is the reason `creditsGranted` is snapshotted at all.

- [ ] **Step 3: Verify the ledger reconciles**

```sql
SELECT p.tran_id, p.amount, p.credits_granted, p.status,
       COUNT(l.id) AS ledger_rows, SUM(l.amount) AS credited
FROM payments p
LEFT JOIN credit_history_logs l ON l.payment_id = p.id
WHERE p.purpose = 'topup'
GROUP BY p.id
ORDER BY p.created_at DESC;
```

Expected: every `confirmed` row has **exactly one** ledger row with `credited = credits_granted`. Every non-confirmed row has **zero**. Any other combination is a money bug — stop and investigate before shipping.

- [ ] **Step 4: Document the sandbox setup in `docs/RUNNING.md`**

Add a section covering: the five env vars, that PayWay cannot reach `localhost` so the webhook needs a deployed URL while the poll path works locally, and the scenario table above as the regression checklist for future payment changes.

- [ ] **Step 5: Commit**

```bash
git add docs/RUNNING.md
git commit -m "docs: ABA PayWay sandbox setup and verification checklist"
```

---

## Phase 2 preview (not in this plan)

Direct booking payment reuses every piece above: `generateTranId("BK")`, the same `settlePayment` (its `claimableStatesFor("booking")` branch is already written and tested), and the same callback. What it adds is `createBookingPayment`, a booking created `pending` with `holdExpiresAt`, settlement flipping the booking to `confirmed` with **no** ledger row, and `lifetime: 10` against the 15-minute hold so the payment window shuts before slots are released. See the design doc, section 7.
