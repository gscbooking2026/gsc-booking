import { describe, expect, it, vi } from "vitest";
import {
  createDeferredCheckout,
  fillCheckoutForm,
  installQuietClose,
  interceptOpenApp,
  quietClose,
  watchSheetHidden,
  type AbaPaywayPlugin,
  checkoutReturnFrom,
} from "./aba-plugin";

// ABA's popup overlay is `position: fixed; z-index: 99999` over the whole
// Mini App, so its own exits are the only way out — and as shipped both are
// wrong for us: its ✕ calls `closeCheckout(true)`, which needs a
// `window.confirm()` the Telegram WebView may suppress, and its iframe's
// `{close}` message calls `closeCheckout(false)`, which runs
// `location.reload()` and wipes the waiting screen. Both reach the method
// through the `AbaPayway` instance, so replacing it there is enough.
function fakePlugin() {
  const original = vi.fn();
  const plugin: AbaPaywayPlugin = {
    checkout: vi.fn(),
    closeCheckout: original,
    closeCheckoutByContinueUrl: vi.fn(),
  };
  return { plugin, original };
}

describe("installQuietClose", () => {
  it.each([true, false])(
    "closes through closeCheckoutByContinueUrl, never the original, for closeCheckout(%s)",
    (isAsk) => {
      const { plugin, original } = fakePlugin();

      installQuietClose(plugin, () => {});
      plugin.closeCheckout?.(isAsk);

      expect(original).not.toHaveBeenCalled();
      expect(plugin.closeCheckoutByContinueUrl).toHaveBeenCalledTimes(1);
    },
  );

  it("tells the owner the popup is gone", () => {
    const { plugin } = fakePlugin();
    const onClosed = vi.fn();

    installQuietClose(plugin, onClosed);
    plugin.closeCheckout?.(true);

    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it("still tells the owner when the plugin's DOM is already gone", () => {
    const { plugin } = fakePlugin();
    plugin.closeCheckoutByContinueUrl = vi.fn(() => {
      throw new TypeError("Cannot read properties of null");
    });
    const onClosed = vi.fn();

    installQuietClose(plugin, onClosed);

    expect(() => plugin.closeCheckout?.(false)).not.toThrow();
    expect(onClosed).toHaveBeenCalledTimes(1);
  });
});

// On phones the plugin's close path is `_abaCheckoutDestroyDrawer()`, which
// navigates the page to the cancel_url ABA stored in `#payway_cancel_url` —
// a reload that would wipe the receipt the poll just rendered. Removing that
// input first leaves the drawer with nowhere to go.
describe("quietClose", () => {
  it("removes ABA's stored cancel URL before closing, so the drawer can't navigate", () => {
    const order: string[] = [];
    const input = { remove: vi.fn(() => order.push("remove cancel url")) };
    const doc = { getElementById: vi.fn(() => input) };
    const plugin: AbaPaywayPlugin = {
      closeCheckoutByContinueUrl: vi.fn(() => order.push("close")),
    };

    quietClose(plugin, doc);

    expect(doc.getElementById).toHaveBeenCalledWith("payway_cancel_url");
    expect(order).toEqual(["remove cancel url", "close"]);
  });

  it("closes when ABA never stored a cancel URL", () => {
    const plugin: AbaPaywayPlugin = { closeCheckoutByContinueUrl: vi.fn() };

    quietClose(plugin, { getElementById: () => null });

    expect(plugin.closeCheckoutByContinueUrl).toHaveBeenCalledTimes(1);
  });
});

// ABA's sheet asks its parent to open the app by posting `{openApp}`, and
// the plugin answers with `window.location = openApp` — dropped inside
// Telegram's WebView on iOS and an "Oops" page on Android (spike,
// 2026-09-24). Wrapping the plugin's own `window.onmessage` keeps openApp
// away from it entirely and hands it to us instead.
describe("interceptOpenApp", () => {
  const PAYWAY = "https://checkout-sandbox.payway.com.kh";

  function target() {
    const original = vi.fn();
    const win: {
      onmessage: ((e: { origin: string; data: unknown }) => void) | null;
    } = {
      onmessage: original,
    };
    return { win, original };
  }

  it("hands ABA's openApp to us and never to the plugin", () => {
    const { win, original } = target();
    const onOpenApp = vi.fn();

    interceptOpenApp(win, onOpenApp);
    win.onmessage?.({ origin: PAYWAY, data: { openApp: "abamobilebank://x" } });

    expect(onOpenApp).toHaveBeenCalledWith("abamobilebank://x");
    expect(original).not.toHaveBeenCalled();
  });

  it("passes every other message through to the plugin unchanged", () => {
    const { win, original } = target();
    const onOpenApp = vi.fn();
    const event = { origin: PAYWAY, data: { frameHeight: 480 } };

    interceptOpenApp(win, onOpenApp);
    win.onmessage?.(event);

    expect(original).toHaveBeenCalledWith(event);
    expect(onOpenApp).not.toHaveBeenCalled();
  });

  // 2026-11-11: the success screen's button posts merchantUrl, and the plugin
  // answered by reloading the Mini App at continue_success_url.
  it("hands PayWay's merchantUrl to us and never to the plugin", () => {
    const { win, original } = target();
    const onMerchantUrl = vi.fn();

    interceptOpenApp(win, vi.fn(), undefined, onMerchantUrl);
    win.onmessage?.({ origin: PAYWAY, data: { merchantUrl: "https://app/book?tranId=1" } });

    expect(onMerchantUrl).toHaveBeenCalledWith("https://app/book?tranId=1");
    expect(original).not.toHaveBeenCalled();
  });

  it("drops a merchantUrl from anywhere but PayWay without acting on it", () => {
    const { win, original } = target();
    const onMerchantUrl = vi.fn();

    interceptOpenApp(win, vi.fn(), undefined, onMerchantUrl);
    win.onmessage?.({ origin: "https://evil.example", data: { merchantUrl: "https://evil.example" } });

    expect(onMerchantUrl).not.toHaveBeenCalled();
    expect(original).not.toHaveBeenCalled();
  });

  it("drops an openApp from anywhere but PayWay without acting on it", () => {
    const { win, original } = target();
    const onOpenApp = vi.fn();

    interceptOpenApp(win, onOpenApp);
    win.onmessage?.({
      origin: "https://evil.example",
      data: { openApp: "abamobilebank://x" },
    });

    expect(onOpenApp).not.toHaveBeenCalled();
    expect(original).not.toHaveBeenCalled();
  });

  // The plugin's phone path hard-sets the sheet to 400px ~1.3 s after
  // opening. When PayWay's page reports its real height sooner, that fixed
  // value overwrites it and the sheet is cut off (on-device, 2026-09-24). The
  // wrapper records the latest height so the hook can put it back.
  it("reports PayWay's frameHeight while still passing it to the plugin", () => {
    const { win, original } = target();
    const onFrameHeight = vi.fn();
    const event = { origin: PAYWAY, data: { frameHeight: 612 } };

    interceptOpenApp(win, vi.fn(), onFrameHeight);
    win.onmessage?.(event);

    expect(onFrameHeight).toHaveBeenCalledWith(612);
    expect(original).toHaveBeenCalledWith(event);
  });

  it("ignores a frameHeight that isn't a positive number or isn't from PayWay", () => {
    const { win } = target();
    const onFrameHeight = vi.fn();

    interceptOpenApp(win, vi.fn(), onFrameHeight);
    win.onmessage?.({ origin: PAYWAY, data: { frameHeight: "612" } });
    win.onmessage?.({ origin: PAYWAY, data: { frameHeight: 0 } });
    win.onmessage?.({
      origin: "https://evil.example",
      data: { frameHeight: 612 },
    });

    expect(onFrameHeight).not.toHaveBeenCalled();
  });

  it("wraps only once, however often the popup is opened", () => {
    const { win, original } = target();
    const onOpenApp = vi.fn();

    interceptOpenApp(win, onOpenApp);
    interceptOpenApp(win, onOpenApp);
    win.onmessage?.({ origin: PAYWAY, data: { frameHeight: 1 } });

    expect(original).toHaveBeenCalledTimes(1);
  });
});

// The checkout never leaves Telegram (user decision, 2026-09-24): a Pay tap
// that lands before ABA's script is ready — it arrives ~1 s after load — is
// held and opened the moment the plugin is ready, never sent to a browser.
describe("createDeferredCheckout", () => {
  it("opens straight away once the plugin is ready", () => {
    const openNow = vi.fn();
    const checkout = createDeferredCheckout(openNow);

    checkout.markReady();
    checkout.request("GSC-1");

    expect(openNow).toHaveBeenCalledWith("GSC-1");
  });

  it("holds a request made before the plugin is ready and opens it on ready", () => {
    const openNow = vi.fn();
    const checkout = createDeferredCheckout(openNow);

    checkout.request("GSC-1");
    expect(openNow).not.toHaveBeenCalled();

    checkout.markReady();
    expect(openNow).toHaveBeenCalledTimes(1);
    expect(openNow).toHaveBeenCalledWith("GSC-1");
  });

  it("opens only the latest held request", () => {
    const openNow = vi.fn();
    const checkout = createDeferredCheckout(openNow);

    checkout.request("GSC-1");
    checkout.request("GSC-2");
    checkout.markReady();

    expect(openNow).toHaveBeenCalledTimes(1);
    expect(openNow).toHaveBeenCalledWith("GSC-2");
  });

  it("gives up on a held request, reporting it, and never opens it later", () => {
    const openNow = vi.fn();
    const checkout = createDeferredCheckout(openNow);

    checkout.request("GSC-1");
    expect(checkout.giveUp()).toBe("GSC-1");
    checkout.markReady();

    expect(openNow).not.toHaveBeenCalled();
  });

  it("reports nothing to give up when no request is held", () => {
    const checkout = createDeferredCheckout(vi.fn());

    expect(checkout.giveUp()).toBeNull();
  });
});

// The form ABA's plugin submits into its iframe must carry the tranId at the
// moment it submits — 300 ms after checkout() on phones. As a React-rendered
// hidden input (`defaultValue=""`) it didn't: a re-render of the top-up's
// BalanceCard in between restored the empty default, and /pay/open answered
// "Missing payment reference" inside the sheet (on-device, 2026-09-24). So
// the fields are written straight into the form, owned by nothing else.
describe("fillCheckoutForm", () => {
  type FakeInput = { type: string; name: string; value: string };

  function fakes(initial: FakeInput[] = []) {
    let children: FakeInput[] = [...initial];
    const form = {
      replaceChildren: vi.fn(() => {
        children = [];
      }),
      appendChild: vi.fn((node: FakeInput) => {
        children.push(node);
        return node;
      }),
      get children() {
        return children;
      },
    };
    const doc = {
      createElement: vi.fn(() => ({ type: "", name: "", value: "" })),
    };
    return { form, doc };
  }

  it("writes the tranId and the embed flag as hidden fields", () => {
    const { form, doc } = fakes();

    fillCheckoutForm(form, doc, "GSC-260924-HFJZQWRI");

    expect(form.children).toEqual([
      { type: "hidden", name: "tranId", value: "GSC-260924-HFJZQWRI" },
      { type: "hidden", name: "embed", value: "1" },
    ]);
  });

  it("replaces whatever the form held before, including the plugin's is_plugin_js", () => {
    const { form, doc } = fakes([
      { type: "hidden", name: "tranId", value: "GSC-OLD" },
      { type: "hidden", name: "is_plugin_js", value: "true" },
    ]);

    fillCheckoutForm(form, doc, "GSC-NEW");

    expect(form.children.map((c) => `${c.name}=${c.value}`)).toEqual([
      "tranId=GSC-NEW",
      "embed=1",
    ]);
  });
});

// On phones ABA's drawer also closes by a tap on its grey background or a
// swipe down (bs.js) — both only set `aria-hidden="true"` on
// #aba_checkout_sheet and never call closeCheckout, so installQuietClose
// never heard them and a closed popup left Pay on "Processing…" (on-device,
// 2026-10-07). watchSheetHidden hears the attribute itself.
describe("watchSheetHidden", () => {
  function fakeSheet(initial: string) {
    let value = initial;
    let callback: (() => void) | null = null;
    const sheet = {
      getAttribute: (name: string) => (name === "aria-hidden" ? value : null),
    };
    class FakeObserver {
      constructor(cb: () => void) {
        callback = cb;
      }
      observe = vi.fn();
      disconnect = vi.fn(() => {
        callback = null;
      });
    }
    const set = (next: string) => {
      value = next;
      callback?.();
    };
    return { sheet, FakeObserver, set };
  }

  it("fires once when the shown drawer is hidden (background tap / swipe down)", () => {
    const { sheet, FakeObserver, set } = fakeSheet("false");
    const onHidden = vi.fn();
    watchSheetHidden(sheet, onHidden, FakeObserver);
    set("true");
    set("true");
    expect(onHidden).toHaveBeenCalledTimes(1);
  });

  it("does not fire while the drawer stays shown", () => {
    const { sheet, FakeObserver, set } = fakeSheet("false");
    const onHidden = vi.fn();
    watchSheetHidden(sheet, onHidden, FakeObserver);
    set("false");
    expect(onHidden).not.toHaveBeenCalled();
  });

  it("waits for the drawer to be shown before a hide counts", () => {
    // The plugin shows the sheet a moment after checkout() — a hidden sheet
    // at watch time is not yet a close.
    const { sheet, FakeObserver, set } = fakeSheet("true");
    const onHidden = vi.fn();
    watchSheetHidden(sheet, onHidden, FakeObserver);
    set("true");
    expect(onHidden).not.toHaveBeenCalled();
    set("false");
    set("true");
    expect(onHidden).toHaveBeenCalledTimes(1);
  });

  it("stops listening once disconnected", () => {
    const { sheet, FakeObserver, set } = fakeSheet("false");
    const onHidden = vi.fn();
    const stop = watchSheetHidden(sheet, onHidden, FakeObserver);
    stop();
    set("true");
    expect(onHidden).not.toHaveBeenCalled();
  });
});

// app/pay/return's message (2026-11-10/11): PayWay loads our cancel_url and
// continue_success_url inside its iframe, and that page posts the outcome up.
describe("checkoutReturnFrom", () => {
  it("reads a cancel", () => {
    expect(checkoutReturnFrom({ gscCheckoutCancelled: "GSC-1" })).toEqual({
      tranId: "GSC-1",
      outcome: "cancelled",
    });
  });

  it("reads a success", () => {
    expect(checkoutReturnFrom({ gscCheckoutDone: "GSC-1" })).toEqual({
      tranId: "GSC-1",
      outcome: "done",
    });
  });

  it.each([
    null,
    undefined,
    "GSC-1",
    {},
    { gscCheckoutCancelled: "" },
    { gscCheckoutDone: 1 },
    { cancel_url: "https://x" },
    { close: true },
  ])("ignores %j", (data) => {
    expect(checkoutReturnFrom(data)).toBeNull();
  });
});
