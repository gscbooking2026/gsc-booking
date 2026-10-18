import { describe, expect, it } from "vitest";
import { CustomerFetchError } from "./api";
import {
  abandonRetryDelayMs,
  formatTimeLeft,
  isCheckoutClosed,
  isDefinitivePollFailure,
  shouldRetryAbandon,
} from "./payment-poll";

// R1 (final-fix-report, round 2): the poll's catch block used to key "stop
// polling" on `status === 500` alone, which a transport blip surfaced by the
// route as a bare framework 500 could trigger just as easily as a genuine
// PaymentError verdict — dropping the customer back to the package list and
// inviting a second payment for a payment that may have already gone
// through. `isDefinitivePollFailure` is the extracted, pure decision this
// test pins directly, without needing to render the component (this repo's
// vitest config runs a "node" environment with no jsdom/testing-library, and
// the fix must not add either).
describe("isDefinitivePollFailure", () => {
  it("is true for a CustomerFetchError with status 500 — a genuine PaymentError verdict", () => {
    // The one status the poll route (app/api/customer/payments/[tranId]/
    // route.ts) ever maps a thrown PaymentError to.
    expect(isDefinitivePollFailure(new CustomerFetchError("contact support", 500))).toBe(true);
  });

  it("is false for a CustomerFetchError with status 503 — the route's transient mapping", () => {
    // Must-keep behaviour: PayWay itself blipping (a transport PaywayError)
    // is mapped by the route to 503, specifically so the poll keeps going
    // instead of surfacing a false "payment failed."
    expect(
      isDefinitivePollFailure(
        new CustomerFetchError("Temporarily unable to check this payment. Please try again shortly.", 503),
      ),
    ).toBe(false);
  });

  it.each([400, 404, 502])(
    "is false for any other CustomerFetchError status (%i) — only 500 is definitive",
    (status) => {
      expect(isDefinitivePollFailure(new CustomerFetchError("x", status))).toBe(false);
    },
  );

  it("is false for a bare network failure (no response at all, so no status)", () => {
    // Must-keep behaviour: a dropped poll is NOT a failed payment. A
    // fetch-level failure (connection dropped, DNS failure, offline) throws
    // a plain TypeError with no `status` — never a CustomerFetchError, since
    // that class only wraps a response that actually arrived.
    expect(isDefinitivePollFailure(new TypeError("Failed to fetch"))).toBe(false);
    expect(isDefinitivePollFailure(new Error("network error"))).toBe(false);
  });
});

describe("formatTimeLeft", () => {
  const expires = 1_000_000;

  it("counts down in m:ss", () => {
    expect(formatTimeLeft(expires, expires - 180_000)).toBe("3:00");
    expect(formatTimeLeft(expires, expires - 161_000)).toBe("2:41");
    expect(formatTimeLeft(expires, expires - 9_000)).toBe("0:09");
  });

  it("rounds up, so the last payable second reads 0:01, never 0:00", () => {
    expect(formatTimeLeft(expires, expires - 400)).toBe("0:01");
  });

  it("is null once the checkout has closed", () => {
    expect(formatTimeLeft(expires, expires)).toBeNull();
    expect(formatTimeLeft(expires, expires + 5_000)).toBeNull();
  });

  it("is null with no expiry", () => {
    expect(formatTimeLeft(null, expires)).toBeNull();
  });
});

describe("isCheckoutClosed", () => {
  it("closes when a poll reads expired, whatever the clock says", () => {
    expect(isCheckoutClosed("expired", null, 0)).toBe(true);
    expect(isCheckoutClosed("expired", 10_000, 0)).toBe(true);
  });

  it("closes at 0:00 on the clock, even while the server still reads pending", () => {
    expect(isCheckoutClosed("pending", 10_000, 9_999)).toBe(false);
    expect(isCheckoutClosed("pending", 10_000, 10_000)).toBe(true);
  });

  it("closes on the clock when the poll itself failed", () => {
    expect(isCheckoutClosed(null, 10_000, 10_001)).toBe(true);
  });

  it("never closes on the clock with no known expiry", () => {
    expect(isCheckoutClosed("pending", null, 1e15)).toBe(false);
    expect(isCheckoutClosed(null, undefined, 1e15)).toBe(false);
  });
});

// Closing ABA's popup expires the booking at once (2026-10-07) — so a failed
// /abandon is retried rather than left for the hold to run out.
describe("shouldRetryAbandon", () => {
  it("retries a dropped request (no response at all)", () => {
    expect(shouldRetryAbandon(new TypeError("Failed to fetch"))).toBe(true);
  });

  it("retries a server-side failure", () => {
    expect(shouldRetryAbandon(new CustomerFetchError("x", 500))).toBe(true);
    expect(shouldRetryAbandon(new CustomerFetchError("x", 503))).toBe(true);
  });

  it("does not retry a client error — the same request would fail again", () => {
    expect(shouldRetryAbandon(new CustomerFetchError("x", 404))).toBe(false);
    expect(shouldRetryAbandon(new CustomerFetchError("x", 401))).toBe(false);
  });
});

describe("abandonRetryDelayMs", () => {
  it("backs off from 1s, doubling, capped at 10s", () => {
    expect([0, 1, 2, 3, 4, 5].map(abandonRetryDelayMs)).toEqual([
      1000, 2000, 4000, 8000, 10000, 10000,
    ]);
  });
});
