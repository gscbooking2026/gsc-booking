import { describe, expect, it } from "vitest";
import {
  ABA_PAYMENT_OPTION,
  checkoutBridgeUrl,
  isPhonePlatform,
  usesInAppCheckout,
} from "./aba-checkout";

// The URL both the booking screen and the top-up sheet hand to Telegram's
// `openLink`. Pinned here rather than left inline at two call sites, because
// two of its properties are load-bearing and neither is visible by reading
// the string: it must be ABSOLUTE (openLink rejects a relative URL outright),
// and the reference must be encoded (it is interpolated into a query string).
// This repo's vitest runs a "node" environment with no jsdom, so the origin
// is a parameter rather than something read off `window` inside.
describe("checkoutBridgeUrl", () => {
  it("is absolute — openLink refuses a relative URL", () => {
    const url = checkoutBridgeUrl("https://app.example.com", "GSC-260916-ABCD1234");

    expect(url).toBe("https://app.example.com/pay/open?tranId=GSC-260916-ABCD1234");
    expect(() => new URL(url)).not.toThrow();
  });

  it("encodes the reference rather than pasting it into the query raw", () => {
    const url = checkoutBridgeUrl("https://app.example.com", "GSC 1&x=2");

    expect(url).toBe("https://app.example.com/pay/open?tranId=GSC%201%26x%3D2");
    expect(new URL(url).searchParams.get("tranId")).toBe("GSC 1&x=2");
  });
});

// Which Telegram clients get ABA's checkout popup inside the Mini App: every
// real Telegram client — a modal on desktop/web, ABA's bottom sheet on
// phones (user decision, 2026-09-24). An allow-list on purpose: an unknown
// client, or a plain browser tab with no Telegram at all, keeps the external
// hand-off that works everywhere.
describe("usesInAppCheckout", () => {
  it.each(["tdesktop", "macos", "weba", "webk", "unigram", "ios", "android", "android_x"])(
    "is true for the Telegram client %s",
    (platform) => {
      expect(usesInAppCheckout(platform)).toBe(true);
    },
  );

  it.each(["unknown", ""])("is false for %s", (platform) => {
    expect(usesInAppCheckout(platform)).toBe(false);
  });

  it("is false outside Telegram, where there is no platform at all", () => {
    expect(usesInAppCheckout(undefined)).toBe(false);
  });

  it("does not match on a prefix or different casing", () => {
    expect(usesInAppCheckout("tdesktop2")).toBe(false);
    expect(usesInAppCheckout("iOS")).toBe(false);
  });
});

// Phones can't scan the QR they are showing, so they are the clients that
// need ABA's app hand-off — and never the "Scan the QR code…" copy.
describe("isPhonePlatform", () => {
  it.each(["ios", "android", "android_x"])("is true for %s", (platform) => {
    expect(isPhonePlatform(platform)).toBe(true);
  });

  it.each(["tdesktop", "macos", "weba", "webk", "unigram", "unknown", "", undefined])(
    "is false for %s",
    (platform) => {
      expect(isPhonePlatform(platform)).toBe(false);
    },
  );
});

// User decision (2026-09-24): plain `abapay_khqr`. Its checkout page is the
// KHQR only, and PayWay returns no `abapay_deeplink` for it (spike,
// 2026-09-24) — so /pay/open's iPhone "Open ABA app" page never triggers and
// phones pay from the QR. Switching back to `abapay_khqr_deeplink` restores
// the app hand-off.
describe("ABA_PAYMENT_OPTION", () => {
  it("is plain KHQR", () => {
    expect(ABA_PAYMENT_OPTION).toBe("abapay_khqr");
  });
});
