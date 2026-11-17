import { describe, expect, it } from "vitest";
import { shouldAttemptResume } from "./resume-topup";

// The bug this pins, found by running the app rather than by any test: the
// resume lookup used to be guarded by a `resumeAttemptedRef` one-shot latch
// set before the fetch was awaited. React 19's StrictMode remounts a
// component on mount — the cleanup of the first run cancels the in-flight
// fetch, and the second run reads the latch as already-true and never
// refetches. Net effect, observed in the browser: the open payment is
// fetched, found, and thrown away, and the confirming card never appears.
//
// So the guard must be a pure function of what the component currently
// HOLDS, never of what it has previously ATTEMPTED — a predicate in that
// shape cannot latch, and re-running the effect after a cancelled attempt
// re-issues the lookup instead of skipping it.
describe("shouldAttemptResume", () => {
  it("attempts when nothing is held — the plain mount case", () => {
    expect(shouldAttemptResume({ checkout: null, resumed: null, dismissed: false })).toBe(true);
  });

  it("attempts AGAIN after a cancelled attempt — the StrictMode remount that regressed", () => {
    // There is no "attempted" input to pass: re-running with the same
    // still-empty state must decide the same way it did the first time.
    // This is the whole fix — a latch would answer false here.
    const state = { checkout: null, resumed: null, dismissed: false };
    expect(shouldAttemptResume(state)).toBe(true);
    expect(shouldAttemptResume(state)).toBe(true);
  });

  it("does not attempt once a payment is already resumed", () => {
    expect(
      shouldAttemptResume({
        checkout: null,
        resumed: { tranId: "GSC-1", amount: 14, credits: 15 },
        dismissed: false,
      }),
    ).toBe(false);
  });

  it("does not attempt while this session's own checkout is in hand", () => {
    // The parent's freshly-started top-up takes precedence; looking it up
    // again would be a redundant round trip for something already held.
    expect(
      shouldAttemptResume({
        checkout: { tranId: "GSC-2", amount: 14, credits: 15 },
        resumed: null,
        dismissed: false,
      }),
    ).toBe(false);
  });

  it("does not attempt after the customer dismissed the card", () => {
    // Must-keep behaviour: dismissing is the one thing that has to stick.
    // Without it a re-runnable effect would resurrect the card immediately,
    // which is the failure mode the old latch existed to prevent.
    expect(shouldAttemptResume({ checkout: null, resumed: null, dismissed: true })).toBe(false);
  });
});
