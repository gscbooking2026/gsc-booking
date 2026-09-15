import { describe, expect, it } from "vitest";
import { CustomerFetchError } from "../_lib/api";
import { isDefinitivePollFailure } from "./topup-sheet";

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
