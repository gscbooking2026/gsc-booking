/**
 * The slice of ABA's checkout.prod.js instance (`AbaPayway`) the Mini App
 * touches. Methods are optional because it is a third-party script read at
 * runtime; nothing here may assume its shape.
 */
export type AbaPaywayPlugin = {
  checkout?: () => void;
  closeCheckout?: (isAsk?: boolean) => void;
  closeCheckoutByContinueUrl?: () => void;
};

/**
 * Replaces the plugin's `closeCheckout` on this instance with a quiet close.
 *
 * The popup's overlay covers the whole Mini App (`position: fixed;
 * z-index: 99999`), so its own exits are the customer's only way out, and as
 * shipped neither suits us:
 *  - its ✕ calls `closeCheckout(true)`, which asks `window.confirm()` first —
 *    a WebView that suppresses `confirm()` answers false and the popup never
 *    closes; when it does close, it navigates to cancel_url or reloads;
 *  - its iframe's `{close}` message (e.g. the OK on ABA's own error screens,
 *    which also delete the ✕) calls `closeCheckout(false)`, which runs
 *    `location.reload()` and wipes the waiting screen and its poll.
 * Both reach the method through the `AbaPayway` instance, so an own property
 * there wins over the prototype. The quiet version only clears the plugin's
 * DOM — the waiting screen underneath and its poll stay as they were.
 */
export function installQuietClose(
  plugin: AbaPaywayPlugin,
  onClosed: () => void,
  doc?: ElementLookup,
): void {
  plugin.closeCheckout = () => {
    onClosed();
    quietClose(plugin, doc);
  };
}

/** What watchSheetHidden reads of `#aba_checkout_sheet`. */
export type SheetLike = { getAttribute(name: string): string | null };
type ObserverCtor = new (callback: () => void) => {
  observe(
    target: unknown,
    options: { attributes: boolean; attributeFilter: string[] },
  ): void;
  disconnect(): void;
};

/**
 * Hears ABA's phone drawer being dismissed without its ✕.
 *
 * On phones the drawer (bs.js) also closes on a tap on its grey background
 * and on a swipe down. Both only set `aria-hidden="true"` on
 * `#aba_checkout_sheet` — neither calls `closeCheckout`, so
 * installQuietClose never hears them (on-device, 2026-10-07: the popup was
 * gone and Pay stayed on "Processing…"). This watches the attribute itself
 * and calls `onHidden` once, the first time a shown drawer goes hidden. A
 * sheet still hidden at watch time doesn't count — the plugin shows it a
 * moment after `checkout()`. Returns the disconnect.
 */
export function watchSheetHidden(
  sheet: SheetLike,
  onHidden: () => void,
  Observer: ObserverCtor = MutationObserver as unknown as ObserverCtor,
): () => void {
  let shown = sheet.getAttribute("aria-hidden") === "false";
  const observer = new Observer(() => {
    const hidden = sheet.getAttribute("aria-hidden") === "true";
    if (!hidden) {
      shown = true;
    } else if (shown) {
      observer.disconnect();
      onHidden();
    }
  });
  observer.observe(sheet, {
    attributes: true,
    attributeFilter: ["aria-hidden"],
  });
  return () => observer.disconnect();
}

/** The one DOM call quietClose makes — a parameter so node tests can fake it. */
export type ElementLookup = {
  getElementById(id: string): { remove(): void } | null;
};

/**
 * Removes ABA's popup without navigating anywhere.
 *
 * On desktop `closeCheckoutByContinueUrl()` only clears the plugin's DOM. On
 * a phone it runs `_abaCheckoutDestroyDrawer()`, which then sends the page to
 * the cancel_url ABA stashed in `#payway_cancel_url` — a reload that would
 * wipe the receipt the poll just put on screen. Removing that input first
 * leaves the drawer nowhere to go.
 */
export function quietClose(plugin: AbaPaywayPlugin, doc?: ElementLookup): void {
  try {
    doc?.getElementById("payway_cancel_url")?.remove();
    plugin.closeCheckoutByContinueUrl?.();
  } catch {
    // The plugin's container is already gone — nothing left to close.
  }
}

/**
 * What app/pay/return's message says (2026-11-10/11), or null for any other
 * message. That page is PayWay's `cancel_url` and `continue_success_url`,
 * both loaded inside its checkout iframe — its QR page's back arrow, its
 * hosted success screen's button — so the outcome reaches the Mini App as a
 * message from ABA's iframe, not as a navigation.
 */
export function checkoutReturnFrom(
  data: unknown,
): { tranId: string; outcome: "done" | "cancelled" } | null {
  if (data === null || typeof data !== "object") return null;
  const message = data as {
    gscCheckoutCancelled?: unknown;
    gscCheckoutDone?: unknown;
  };
  const valid = (v: unknown): v is string => typeof v === "string" && v !== "";
  if (valid(message.gscCheckoutCancelled)) {
    return { tranId: message.gscCheckoutCancelled, outcome: "cancelled" };
  }
  if (valid(message.gscCheckoutDone)) {
    return { tranId: message.gscCheckoutDone, outcome: "done" };
  }
  return null;
}

/** What interceptOpenApp needs of `window`. */
export type MessageTarget = {
  onmessage: ((event: { origin: string; data: unknown }) => void) | null;
};

const INTERCEPT = "__gscOpenAppIntercept";

function isPaywayOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    const host = url.hostname.toLowerCase();
    return (
      url.protocol === "https:" &&
      (host === "payway.com.kh" || host.endsWith(".payway.com.kh"))
    );
  } catch {
    return false;
  }
}

/**
 * Takes ABA's "open the app" request away from the plugin.
 *
 * The sheet's app button posts `{openApp: "abamobilebank://…"}` to its
 * parent, and the plugin's `window.onmessage` answers with
 * `window.location = openApp`. Inside Telegram that is dropped on iOS and
 * lands on an "Oops" page on Android (spike, 2026-09-24). So the plugin's
 * handler is wrapped: an openApp from PayWay goes to `onOpenApp` instead,
 * an openApp from anywhere else is dropped, and every other message reaches
 * the plugin untouched. Idempotent — reopening the popup only swaps the
 * callbacks.
 *
 * `onFrameHeight` also hears PayWay's `{frameHeight}` (still passed on to
 * the plugin): on phones the plugin hard-sets the sheet to 400px ~1.3 s after
 * opening, overwriting a real height that arrived sooner and cutting the
 * sheet off — the hook re-applies the latest one afterwards.
 *
 * `onMerchantUrl` takes PayWay's `{merchantUrl}` away from the plugin too
 * (2026-11-11). The popup's success screen sends it from its button (and
 * straight away when the merchant auto-redirects); the plugin answers by
 * navigating the whole Mini App to continue_success_url — a reload that
 * wiped the receipt. The hook closes the popup quietly instead. One from
 * anywhere but PayWay is dropped.
 */
export function interceptOpenApp(
  target: MessageTarget,
  onOpenApp: (deeplink: string) => void,
  onFrameHeight: (height: number) => void = () => {},
  onMerchantUrl: (url: string) => void = () => {},
): void {
  type Callbacks = {
    onOpenApp: (deeplink: string) => void;
    onFrameHeight: (height: number) => void;
    onMerchantUrl: (url: string) => void;
  };
  const current = target.onmessage as
    | (NonNullable<MessageTarget["onmessage"]> & { [INTERCEPT]?: Callbacks })
    | null;
  if (current?.[INTERCEPT]) {
    current[INTERCEPT].onOpenApp = onOpenApp;
    current[INTERCEPT].onFrameHeight = onFrameHeight;
    current[INTERCEPT].onMerchantUrl = onMerchantUrl;
    return;
  }

  const original = current;
  const state: Callbacks = { onOpenApp, onFrameHeight, onMerchantUrl };
  const wrapper = (event: { origin: string; data: unknown }) => {
    const data = event.data;
    if (data !== null && typeof data === "object" && "openApp" in data) {
      const openApp = (data as { openApp: unknown }).openApp;
      if (isPaywayOrigin(event.origin) && typeof openApp === "string") {
        state.onOpenApp(openApp);
      }
      return;
    }
    if (data !== null && typeof data === "object" && "merchantUrl" in data) {
      const url = (data as { merchantUrl: unknown }).merchantUrl;
      if (isPaywayOrigin(event.origin) && typeof url === "string") {
        state.onMerchantUrl(url);
      }
      return;
    }
    if (data !== null && typeof data === "object" && "frameHeight" in data) {
      const height = (data as { frameHeight: unknown }).frameHeight;
      if (
        isPaywayOrigin(event.origin) &&
        typeof height === "number" &&
        height > 0
      ) {
        state.onFrameHeight(height);
      }
    }
    original?.call(target, event);
  };
  target.onmessage = Object.assign(wrapper, { [INTERCEPT]: state });
}

/**
 * Holds a checkout requested before ABA's plugin is ready.
 *
 * The checkout never leaves Telegram (user decision, 2026-09-24), so a Pay
 * tap that lands before `AbaPayway` exists — it appears ~1 s after the
 * script loads — can't fall back to a browser. It is held instead and opened
 * on `markReady()`; only the latest request is kept. `giveUp()` drops it
 * (the plugin never arrived) and reports which one was dropped.
 */
export function createDeferredCheckout(openNow: (tranId: string) => void) {
  let ready = false;
  let pending: string | null = null;
  return {
    request(tranId: string) {
      if (ready) openNow(tranId);
      else pending = tranId;
    },
    markReady() {
      ready = true;
      if (pending !== null) {
        const tranId = pending;
        pending = null;
        openNow(tranId);
      }
    },
    giveUp(): string | null {
      const tranId = pending;
      pending = null;
      return tranId;
    },
  };
}

/** The DOM calls fillCheckoutForm makes — parameters so node tests can fake them. */
export type CheckoutFormLike<T> = {
  replaceChildren(): void;
  appendChild(node: T): unknown;
};
export type InputFactory<
  T extends { type: string; name: string; value: string },
> = {
  createElement(tag: "input"): T;
};

/**
 * Writes the fields ABA's plugin submits into its iframe: our tranId, and
 * `embed=1` so /pay/open answers with PayWay's page (never the top-level
 * iPhone app page) inside the popup.
 *
 * Written straight into the form, replacing whatever it held — including
 * the `is_plugin_js` input checkout() appends on every call — rather than as
 * React-rendered inputs. On phones the plugin submits 300 ms after
 * checkout(); a React re-render in between (the top-up's BalanceCard updates
 * right then) restored a hidden input's `defaultValue=""` and the sheet
 * showed "Missing payment reference" (on-device, 2026-09-24).
 */
export function fillCheckoutForm<
  T extends { type: string; name: string; value: string },
>(form: CheckoutFormLike<T>, doc: InputFactory<T>, tranId: string): void {
  form.replaceChildren();
  for (const [name, value] of [
    ["tranId", tranId],
    ["embed", "1"],
  ] as const) {
    const input = doc.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
}
