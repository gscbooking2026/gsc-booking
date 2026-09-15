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
