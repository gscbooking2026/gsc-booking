import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CREATE_TRANSACTION_HASH_ORDER,
  buildReturnDeeplink,
  checkTransaction,
  createTransaction,
  formatReqTime,
  generateTranId,
  hashFields,
  mapStatusCode,
  PaywayError,
  pushBackUrl,
  viewTypeFor,
  type CreateTransactionInput,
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
    // "GSC-260915-K3F9QX2M" is 19, leaving one character of headroom. This is
    // the binding protocol constraint: a tran_id PayWay truncates would break
    // every later lookup for that payment.
    expect(generateTranId().length).toBeLessThanOrEqual(20);
  });

  it("uses the GSC prefix and a YYMMDD stamp", () => {
    // Anchored, so it pins the exact shape — a longer prefix fails here
    // rather than silently producing a truncated tran_id in production.
    expect(generateTranId(new Date("2026-09-15T00:00:00.000Z"))).toMatch(
      /^GSC-260915-[0-9A-Z]{8}$/,
    );
  });

  it("uses one prefix for every payment kind", () => {
    // Top-ups and booking payments deliberately share GSC-. The prefix is
    // decorative — a payment's kind comes from `Payment.purpose`, never from
    // parsing this string — so there is nothing for a caller to choose.
    const topup = generateTranId(new Date("2026-09-15T00:00:00.000Z"));
    const booking = generateTranId(new Date("2026-09-15T00:00:00.000Z"));
    expect(topup.slice(0, 11)).toBe(booking.slice(0, 11));
    expect(topup.slice(0, 4)).toBe("GSC-");
  });

  it("does not repeat across many calls", () => {
    const ids = new Set(Array.from({ length: 1000 }, () => generateTranId()));
    expect(ids.size).toBe(1000);
  });
});

describe("PaywayError.definitive — set only at the source of an actual ABA rejection", () => {
  // `postForm` is private to this module and is exercised indirectly, via
  // createTransaction, with `fetch` stubbed. lib/core/payments.ts decides
  // whether a failed top-up checkout may be marked `failed` (terminal, and
  // outside claimableStatesFor("topup")) based on `definitive`, so the flag
  // must be true ONLY where ABA is actually on record refusing the request.
  //
  // The gap this closes: earlier tests for that decision fabricated a
  // PaywayError inside payments.test.ts, which pins the *caller's* handling
  // of the flag but never asserts payway.ts sets it correctly at the throw
  // site. A future edit that flips `definitive` to `true` at either of
  // postForm's other two throw sites (transport failure, non-JSON body) would
  // silently reopen the money-stranding bug closed across two review rounds,
  // with every other test in the suite still green.
  const envVars = {
    ABA_PAYWAY_BASE_URL: "https://sandbox.payway.example/v1/payments",
    ABA_PAYWAY_MERCHANT_ID: "test-merchant",
    ABA_PAYWAY_API_KEY: "test-api-key",
    ABA_PAYWAY_RETURN_URL: "https://example.com/return",
    ABA_PAYWAY_CONTINUE_SUCCESS_URL: "https://example.com/continue",
  };

  const input: CreateTransactionInput = {
    tranId: "TP-260915-TESTMOCK",
    amount: 20,
    paymentOption: "abapay_khqr",
    continueSuccessUrl: "https://example.com/continue?tranId=TP-1",
    cancelUrl: "https://example.com/continue?tranId=TP-1&cancelled=1",
    lifetimeMinutes: 15,
  };

  beforeEach(() => {
    for (const [key, value] of Object.entries(envVars)) vi.stubEnv(key, value);
  });

  afterEach(() => {
    // Dummy values only, never real credentials — and always restored so no
    // other test in the file (or file run after this one) sees them.
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function captureRejection(): Promise<unknown> {
    try {
      await createTransaction(input);
      return undefined;
    } catch (e) {
      return e;
    }
  }

  it("is false for a non-JSON body — the documented HTML gateway-timeout case", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        status: 504,
        text: () => Promise.resolve("<html>Gateway Timeout</html>"),
      }),
    );

    const caught = await captureRejection();

    expect(caught).toBeInstanceOf(PaywayError);
    expect((caught as PaywayError).definitive).toBe(false);
  });

  it("is false for a transport failure (fetch itself rejects)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network error")));

    const caught = await captureRejection();

    expect(caught).toBeInstanceOf(PaywayError);
    expect((caught as PaywayError).definitive).toBe(false);
  });

  it("is true for a parsed JSON body carrying a non-OK status.code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        status: 200,
        text: () =>
          Promise.resolve(
            JSON.stringify({ status: { code: "1", message: "Insufficient permission" } }),
          ),
      }),
    );

    const caught = await captureRejection();

    expect(caught).toBeInstanceOf(PaywayError);
    expect((caught as PaywayError).definitive).toBe(true);
  });
});

describe("createTransaction — PayWay answering with a redirect to its checkout page", () => {
  // With `payment_option: "abapay_khqr"` PayWay doesn't answer `purchase`
  // with JSON: it 302s to its hosted checkout page, `fetch` follows it, and
  // the final `res.url` is that page. Its last path segment is base64 JSON
  // carrying the same reply the JSON API would have sent.
  const envVars = {
    ABA_PAYWAY_BASE_URL: "https://sandbox.payway.example/v1/payments",
    ABA_PAYWAY_MERCHANT_ID: "test-merchant",
    ABA_PAYWAY_API_KEY: "test-api-key",
    ABA_PAYWAY_RETURN_URL: "https://example.com/return",
    ABA_PAYWAY_CONTINUE_SUCCESS_URL: "https://example.com/continue",
  };

  const input: CreateTransactionInput = {
    tranId: "GSC-260923-EU9SJ54W",
    amount: 18,
    paymentOption: "abapay_khqr",
    continueSuccessUrl: "https://example.com/continue?tranId=GSC-1",
    cancelUrl: "https://example.com/continue?tranId=GSC-1&cancelled=1",
    lifetimeMinutes: 5,
  };

  function checkoutUrl(payload: unknown) {
    const encoded = Buffer.from(JSON.stringify(payload)).toString("base64");
    return `https://checkout-sandbox.payway.com.kh/checkout/${encoded}`;
  }

  function stubRedirect(url: string) {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        redirected: true,
        url,
        text: () => Promise.resolve("<!doctype html><html>checkout</html>"),
      }),
    );
  }

  beforeEach(() => {
    for (const [key, value] of Object.entries(envVars)) vi.stubEnv(key, value);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("returns the page it landed on as the checkout URL, with the reply decoded from it", async () => {
    const url = checkoutUrl({
      qr_string: "000201010212",
      status: { code: "00", message: "Success!", tran_id: input.tranId },
    });
    stubRedirect(url);

    const result = await createTransaction(input);

    expect(result.checkoutQrUrl).toBe(url);
    expect(result.qrString).toBe("000201010212");
    expect(result.statusCode).toBe("00");
    expect(result.message).toBe("Success!");
  });

  it("still returns the checkout URL when the page's payload can't be decoded", async () => {
    const url = "https://checkout-sandbox.payway.com.kh/checkout/not-base64-json";
    stubRedirect(url);

    const result = await createTransaction(input);

    expect(result.checkoutQrUrl).toBe(url);
    expect(result.qrString).toBeUndefined();
  });

  it("treats a non-OK status inside the payload as ABA's definitive rejection", async () => {
    stubRedirect(checkoutUrl({ status: { code: "1", message: "Rejected" } }));

    const caught = await createTransaction(input).catch((e) => e);

    expect(caught).toBeInstanceOf(PaywayError);
    expect((caught as PaywayError).definitive).toBe(true);
  });

  it("refuses a redirect that lands anywhere but an https PayWay page", async () => {
    for (const url of [
      "https://evil.example.com/checkout/x",
      "http://checkout-sandbox.payway.com.kh/checkout/x",
      "https://payway.com.kh.evil.com/checkout/x",
    ]) {
      stubRedirect(url);

      const caught = await createTransaction(input).catch((e) => e);

      expect(caught, url).toBeInstanceOf(PaywayError);
      expect((caught as PaywayError).definitive, url).toBe(false);
    }
  });
});

describe("checkTransaction — the reported amount", () => {
  const envVars = {
    ABA_PAYWAY_BASE_URL: "https://sandbox.payway.example/v1/payments",
    ABA_PAYWAY_MERCHANT_ID: "test-merchant",
    ABA_PAYWAY_API_KEY: "test-api-key",
    ABA_PAYWAY_RETURN_URL: "https://example.com/return",
    ABA_PAYWAY_CONTINUE_SUCCESS_URL: "https://example.com/continue",
  };

  beforeEach(() => {
    for (const [key, value] of Object.entries(envVars)) vi.stubEnv(key, value);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function stubResponse(body: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ status: 200, text: () => Promise.resolve(JSON.stringify(body)) }),
    );
  }

  /* The exact body check-transaction-2 returned for an APPROVED sandbox
   * payment. The amount arrives as `total_amount` — a name the parser did not
   * read, so `total` came back undefined, `amountsAgree` treated that as
   * disagreement, and a paid booking sat `pending` forever while the Mini App
   * polled it. This is that response, verbatim. */
  it("reads total_amount — the name the live API actually uses", async () => {
    stubResponse({
      data: {
        payment_status_code: 0,
        total_amount: 12,
        original_amount: 12,
        refund_amount: 0,
        discount_amount: 0,
        payment_amount: 12,
        payment_currency: "USD",
        apv: "650341",
        payment_status: "APPROVED",
        transaction_date: "2026-09-16 11:04:36",
      },
      status: { code: "00", message: "Success!" },
    });

    const result = await checkTransaction("GSC-260916-TZZZ3158");

    expect(result.paymentStatusCode).toBe(0);
    expect(result.apv).toBe("650341");
    expect(result.total).toBe(12);
  });

  it("still reads the other names PayWay has shipped this figure under", async () => {
    for (const name of ["total", "amount", "totalAmount", "payment_amount"]) {
      stubResponse({ data: { payment_status_code: 0, [name]: 20 }, status: { code: "00" } });
      const result = await checkTransaction("GSC-1");
      expect(result.total, `reported under "${name}"`).toBe(20);
    }
  });

  /* The fail-closed half of the guard, which must survive the fix above: when
   * PayWay reports no amount at all, `total` stays undefined so amountsAgree
   * refuses to settle rather than crediting an unknown sum. */
  it("leaves total undefined when no amount is reported at all", async () => {
    stubResponse({ data: { payment_status_code: 0, apv: "1" }, status: { code: "00" } });

    const result = await checkTransaction("GSC-1");

    expect(result.total).toBeUndefined();
  });
});

describe("buildReturnDeeplink", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("points at the Mini App itself when a short name is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_TELEGRAM_BOT_USERNAME", "gsc_booking_bot");
    vi.stubEnv("NEXT_PUBLIC_TELEGRAM_MINI_APP_SHORT_NAME", "booking");

    const decoded = JSON.parse(
      Buffer.from(buildReturnDeeplink()!, "base64").toString("utf8"),
    );

    // Both platforms get the same destination: a Mini App is one place, and
    // PayWay's two-scheme shape is built for native apps that differ.
    expect(decoded).toEqual({
      ios_scheme: "tg://resolve?domain=gsc_booking_bot&appname=booking",
      android_scheme: "tg://resolve?domain=gsc_booking_bot&appname=booking",
    });
  });

  it("falls back to the bot chat when no Mini App short name is set", () => {
    vi.stubEnv("NEXT_PUBLIC_TELEGRAM_BOT_USERNAME", "gsc_booking_bot");
    vi.stubEnv("NEXT_PUBLIC_TELEGRAM_MINI_APP_SHORT_NAME", "");

    const decoded = JSON.parse(
      Buffer.from(buildReturnDeeplink()!, "base64").toString("utf8"),
    );

    expect(decoded.ios_scheme).toBe("tg://resolve?domain=gsc_booking_bot");
    expect(decoded.ios_scheme).not.toContain("appname");
  });

  /* Unlike paywayConfig, this must never throw: a missing bot username is a
   * worse return journey, not a reason to refuse someone's payment. */
  it("returns undefined rather than throwing when no bot is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_TELEGRAM_BOT_USERNAME", "");

    expect(buildReturnDeeplink()).toBeUndefined();
  });
});

describe("createTransaction — return_deeplink", () => {
  const envVars = {
    ABA_PAYWAY_BASE_URL: "https://sandbox.payway.example/v1/payments",
    ABA_PAYWAY_MERCHANT_ID: "test-merchant",
    ABA_PAYWAY_API_KEY: "test-api-key",
    ABA_PAYWAY_RETURN_URL: "https://example.com/return",
    ABA_PAYWAY_CONTINUE_SUCCESS_URL: "https://example.com/continue",
  };

  const input: CreateTransactionInput = {
    tranId: "TP-260915-TESTMOCK",
    amount: 20,
    paymentOption: "abapay_khqr_deeplink",
    continueSuccessUrl: "https://example.com/continue?tranId=TP-1",
    cancelUrl: "https://example.com/continue?tranId=TP-1&cancelled=1",
    lifetimeMinutes: 15,
  };

  beforeEach(() => {
    for (const [key, value] of Object.entries(envVars)) vi.stubEnv(key, value);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function postedFields(): Promise<Record<string, string>> {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      text: () => Promise.resolve(JSON.stringify({ status: { code: "00" } })),
    });
    vi.stubGlobal("fetch", fetchMock);
    await createTransaction(input);
    const body = fetchMock.mock.calls[0][1].body as FormData;
    return Object.fromEntries(
      [...body.entries()].map(([k, v]) => [k, String(v)]),
    );
  }

  it("posts the configured return_deeplink and hashes it in place", async () => {
    vi.stubEnv("NEXT_PUBLIC_TELEGRAM_BOT_USERNAME", "gsc_booking_bot");
    vi.stubEnv("NEXT_PUBLIC_TELEGRAM_MINI_APP_SHORT_NAME", "booking");

    const fields = await postedFields();

    expect(fields.return_deeplink).toBe(buildReturnDeeplink());
    // The hash must be over the record actually posted — recomputing it here
    // from that record is what catches return_deeplink being sent but hashed
    // as "" (or hashed in the wrong slot), which PayWay rejects.
    expect(fields.hash).toBe(
      hashFields(fields, CREATE_TRANSACTION_HASH_ORDER, envVars.ABA_PAYWAY_API_KEY),
    );
  });

  /* The pre-existing behaviour, pinned: before this field was sent it hashed
   * as the empty string, and an unconfigured deployment must still do exactly
   * that rather than start signing something new. */
  it("posts an empty return_deeplink when no bot is configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_TELEGRAM_BOT_USERNAME", "");

    const fields = await postedFields();

    expect(fields.return_deeplink).toBe("");
    expect(fields.hash).toBe(
      hashFields(fields, CREATE_TRANSACTION_HASH_ORDER, envVars.ABA_PAYWAY_API_KEY),
    );
  });
});

// ABA doesn't sign push-backs, so the callback secret rides on the URL we
// hand ABA and comes back on every push-back (2026-10-02).
describe("pushBackUrl", () => {
  it("adds the secret as ?key=", () => {
    expect(pushBackUrl("https://app.example/api/payments/aba/callback", "s3cret")).toBe(
      "https://app.example/api/payments/aba/callback?key=s3cret",
    );
  });

  it("keeps an existing query string", () => {
    expect(pushBackUrl("https://app.example/cb?env=prod", "s3cret")).toBe(
      "https://app.example/cb?env=prod&key=s3cret",
    );
  });

  it("leaves the URL alone when no secret is set", () => {
    expect(pushBackUrl("https://app.example/cb", undefined)).toBe("https://app.example/cb");
  });
});

// 2026-11-10: the phone path needs `abapay_deeplink` back as JSON, which
// PayWay only answers with for `hosted_view`; ABA's desktop popup needs
// `popup`.
describe("createTransaction — payment_option and view_type", () => {
  const envVars = {
    ABA_PAYWAY_BASE_URL: "https://sandbox.payway.example/v1/payments",
    ABA_PAYWAY_MERCHANT_ID: "test-merchant",
    ABA_PAYWAY_API_KEY: "test-api-key",
    ABA_PAYWAY_RETURN_URL: "https://example.com/return",
    ABA_PAYWAY_CONTINUE_SUCCESS_URL: "https://example.com/continue",
  };

  beforeEach(() => {
    for (const [key, value] of Object.entries(envVars)) vi.stubEnv(key, value);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function postedFields(
    paymentOption: CreateTransactionInput["paymentOption"],
  ): Promise<Record<string, string>> {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      text: () => Promise.resolve(JSON.stringify({ status: { code: "00" } })),
    });
    vi.stubGlobal("fetch", fetchMock);
    await createTransaction({
      tranId: "GSC-261110-TESTMOCK",
      amount: 12,
      paymentOption,
      continueSuccessUrl: "https://example.com/book?tranId=1",
      cancelUrl: "https://example.com/book?tranId=1&cancelled=1",
      lifetimeMinutes: 3,
    });
    const body = fetchMock.mock.calls[0][1].body as FormData;
    return Object.fromEntries(
      [...body.entries()].map(([k, v]) => [k, String(v)]),
    );
  }

  it("posts the deeplink option as hosted_view (phones)", async () => {
    const fields = await postedFields("abapay_khqr_deeplink");

    expect(fields.payment_option).toBe("abapay_khqr_deeplink");
    expect(fields.view_type).toBe("hosted_view");
    expect(fields.hash).toBe(
      hashFields(fields, CREATE_TRANSACTION_HASH_ORDER, envVars.ABA_PAYWAY_API_KEY),
    );
  });

  it("posts plain KHQR as popup (desktop)", async () => {
    const fields = await postedFields("abapay_khqr");

    expect(fields.payment_option).toBe("abapay_khqr");
    expect(fields.view_type).toBe("popup");
  });

  it("maps every option through viewTypeFor", () => {
    expect(viewTypeFor("abapay_khqr_deeplink")).toBe("hosted_view");
    expect(viewTypeFor("abapay_khqr")).toBe("popup");
    expect(viewTypeFor("cards")).toBe("popup");
  });
});
