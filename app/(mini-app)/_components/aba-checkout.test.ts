import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ABA_DEEPLINK_PAYMENT_OPTION,
  ABA_PAYMENT_OPTION,
  checkoutBridgeUrl,
  isAbaDeeplink,
  openAbaApp,
  paymentOptionFor,
  watchAppOpen,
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

// 2026-11-10: phones ask PayWay for the deeplink option and show our own
// "Choose way to pay" page; desktop/web keeps ABA's popup (plain KHQR).
describe("paymentOptionFor", () => {
  it("asks for the deeplink option on a phone", () => {
    expect(paymentOptionFor(true)).toBe(ABA_DEEPLINK_PAYMENT_OPTION);
    expect(ABA_DEEPLINK_PAYMENT_OPTION).toBe("abapay_khqr_deeplink");
  });

  it("keeps plain KHQR (ABA's popup) everywhere else", () => {
    expect(paymentOptionFor(false)).toBe(ABA_PAYMENT_OPTION);
  });
});

describe("isAbaDeeplink", () => {
  it("accepts ABA's own scheme", () => {
    expect(
      isAbaDeeplink("abamobilebank://ababank.com?type=payway&qrcode=000201"),
    ).toBe(true);
  });

  it.each([null, undefined, "", "https://checkout.payway.com.kh/x", "javascript:alert(1)", 42])(
    "rejects %s",
    (value) => {
      expect(isAbaDeeplink(value)).toBe(false);
    },
  );
});

// window.open(deeplink, "_blank") — the one method proven inside Telegram on
// iOS and Android (spike, 2026-10-07).
describe("openAbaApp", () => {
  it("opens the deeplink in a new target", () => {
    const opened: [string, string][] = [];
    const link = "abamobilebank://ababank.com?type=payway&qrcode=000201";

    expect(openAbaApp(link, (url, target) => opened.push([url, target]))).toBe(true);
    expect(opened).toEqual([[link, "_blank"]]);
  });

  it("opens nothing that isn't ABA's scheme", () => {
    const opened: string[] = [];

    expect(openAbaApp("https://evil.example", (url) => opened.push(url))).toBe(false);
    expect(opened).toEqual([]);
  });
});

// 2026-11-10: the ABA app counts as not opened — and ABA's QR page is shown —
// when the Mini App is still in front a few seconds after the tap.
describe("watchAppOpen", () => {
  function fakeTarget() {
    const listeners = new Map<string, Set<() => void>>();
    return {
      addEventListener(type: string, fn: () => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn);
      },
      fire(type: string) {
        for (const fn of [...(listeners.get(type) ?? [])]) fn();
      },
      count() {
        return [...listeners.values()].reduce((n, set) => n + set.size, 0);
      },
    };
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("falls back once when the Mini App never loses the screen", () => {
    const doc = fakeTarget();
    const win = fakeTarget();
    const onNotOpened = vi.fn();
    const onOpened = vi.fn();

    watchAppOpen({ doc, win, onNotOpened, onOpened, timeoutMs: 3000 });
    vi.advanceTimersByTime(2999);
    expect(onNotOpened).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(onNotOpened).toHaveBeenCalledTimes(1);
    expect(onOpened).not.toHaveBeenCalled();
    expect(doc.count() + win.count()).toBe(0);
  });

  it.each([
    ["doc", "visibilitychange"],
    ["win", "pagehide"],
    ["win", "blur"],
  ] as const)("does not fall back after %s %s (ABA opened)", (where, type) => {
    const doc = fakeTarget();
    const win = fakeTarget();
    const onNotOpened = vi.fn();
    const onOpened = vi.fn();

    watchAppOpen({ doc, win, onNotOpened, onOpened, timeoutMs: 3000 });
    (where === "doc" ? doc : win).fire(type);
    (where === "doc" ? doc : win).fire(type);
    vi.advanceTimersByTime(10_000);

    expect(onNotOpened).not.toHaveBeenCalled();
    expect(onOpened).toHaveBeenCalledTimes(1);
    expect(doc.count() + win.count()).toBe(0);
  });

  it("never falls back once cancelled (page gone, or a second tap)", () => {
    const doc = fakeTarget();
    const win = fakeTarget();
    const onNotOpened = vi.fn();

    const stop = watchAppOpen({ doc, win, onNotOpened, timeoutMs: 3000 });
    stop();
    vi.advanceTimersByTime(10_000);

    expect(onNotOpened).not.toHaveBeenCalled();
    expect(doc.count() + win.count()).toBe(0);
  });
});
