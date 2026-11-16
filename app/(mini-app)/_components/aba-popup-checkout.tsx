"use client";

import Script from "next/script";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { toast } from "sonner";
import {
  checkoutReturnFrom,
  createDeferredCheckout,
  fillCheckoutForm,
  installQuietClose,
  interceptOpenApp,
  quietClose,
  watchSheetHidden,
  type AbaPaywayPlugin,
  type MessageTarget,
} from "../_lib/aba-plugin";
import { isPhonePlatform, usesInAppCheckout } from "./aba-checkout";
import { useTelegram } from "./telegram-provider";
import { translateNow } from "../_i18n/store";
// ABA's popup full screen, QR and success screens alike (2026-11-11).
import "./aba-popup-fullscreen.css";
import type { TextKey } from "../_i18n/types";

/**
 * ABA PayWay's own checkout popup, inside the Mini App — the pattern
 * lt-marketplace-revamp uses (components/Evaluer/Page/Payment/index.vue): a
 * modal on Telegram Desktop/Web, ABA's bottom sheet on phones.
 *
 * The checkout itself never falls back to a browser (user decision,
 * 2026-09-24): a Pay tap before the plugin is ready is held until it is; if
 * the plugin never arrives, a toast says so. ABA's in-sheet
 * "open the app" (only shown for `abapay_khqr_deeplink`) would navigate the
 * Mini App to abamobilebank:// — dropped on iOS, an "Oops" page on Android —
 * so it is intercepted and ignored.
 *
 * How the plugin works, as read from its source (2026-09-24):
 *  - checkout2-0.js is a loader. It injects checkout.prod.js after a 1 s
 *    setTimeout, and that declares `const AbaPayway = new AbaPay()` at the top
 *    level of a classic script: a global binding that is NOT a property of
 *    `window`. It is read by bare name below, guarded by `typeof`.
 *  - `AbaPayway.checkout()` builds its own modal and iframe
 *    (`name="aba_webservice"`) and submits `#aba_merchant_request` into it.
 *    The page only has to provide that form. None of it uses jQuery.
 *  - The form GETs our /pay/open, which 302s to PayWay's hosted checkout —
 *    so the iframe inherits its guards (refuses a settled payment, only ever
 *    redirects to an https payway.com.kh URL) and no API has to expose the
 *    checkout URL. The transaction is created server-side, which is also why
 *    ABA's domain whitelist (Error 6) never applies: that only rejects
 *    signed fields posted from a browser.
 *  - When the customer pays or closes, ABA's page may navigate the Mini App
 *    itself to continue_success_url / cancel_url (lib/core/payments.ts);
 *    those land on /book or /bookings, which resume the payment.
 */

declare const AbaPayway: AbaPaywayPlugin | undefined;
/** bs.js's sheet sizer — also a top-level `const`, so read by bare name. */
declare const abaCheckoutSetSheetHeight: ((height: number) => void) | undefined;

function abaPayway() {
  return typeof AbaPayway !== "undefined" ? AbaPayway : undefined;
}

const PLUGIN_SRC = "https://checkout.payway.com.kh/plugins/checkout2-0.js";
/** How often to look for `AbaPayway` once the loader has run, and for how
 *  long before giving up (then Pay shows OPEN_FAILED — never a browser). */
const READY_POLL_MS = 200;
const READY_TIMEOUT_MS = 10_000;
/** After the plugin's phone path hard-sets the sheet to 400px (300 ms +
 *  1 s after checkout()), with margin: when PayWay's real height is put back. */
const SHEET_HEIGHT_FIX_MS = 1_600;


/** Toasted from callbacks, intervals and the script's onError, so always
 *  through `translateNow` — none of them can hold a current `t` without
 *  breaking the stable identities promised below. */
const OPEN_FAILED: TextKey = "payment.openFailed";

export type AbaPopupCheckout = {
  /** True on every Telegram client: `open` shows ABA's popup here. */
  inApp: boolean;
  /** True on Telegram's phone clients — they can't scan the QR they are
   *  showing, so the "Scan the QR code…" copy is desktop-only. */
  phone: boolean;
  /** True on Telegram iOS — Pay asks synchronously there so the ABA app
   *  can open from the tap itself (2026-11-12, `customerPostSync`). */
  ios: boolean;
  /** Shows ABA's popup for `tranId` — at once, or as soon as the plugin is
   *  ready. Never opens a browser: if the popup can't be shown it says so
   *  with a toast. Stable identity. */
  open: (tranId: string) => void;
  /** Removes the popup if this hook opened it. No-op otherwise. Stable
   *  identity. */
  close: () => void;
  /** Hears the customer close the popup themselves — ABA's ✕ or its own
   *  close message — with the tranId it was showing (2026-10-06; the top-up
   *  ends its checkout on it). Never fired by `close()`. One listener at a
   *  time; returns the unsubscribe. Stable identity. */
  onClosed: (listener: (tranId: string) => void) => () => void;
  /** The plugin script and its form. Render exactly once per page. */
  element: ReactNode;
};

export function useAbaPopupCheckout(): AbaPopupCheckout {
  const { webApp } = useTelegram();
  const inApp = usesInAppCheckout(webApp?.platform);
  const phone = isPhonePlatform(webApp?.platform);
  const ios = webApp?.platform === "ios";

  const [scriptReady, setScriptReady] = useState(false);
  // Refs, not state: `open`/`close` must keep one identity for the effects
  // that list them, yet always read the latest values.
  const inAppRef = useRef(inApp);
  const openedRef = useRef(false);
  /** PayWay's latest reported page height, for the sheet-height fix below. */
  const frameHeightRef = useRef<number | null>(null);
  /** Set once the plugin is known not to be coming (load error/timeout). */
  const failedRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  /** The tranId the popup is showing, for `onClosed` listeners. */
  const tranIdRef = useRef<string | null>(null);
  const closedListenerRef = useRef<((tranId: string) => void) | null>(null);
  /** Stops watching the phone drawer for a background tap / swipe down. */
  const stopSheetWatchRef = useRef<(() => void) | null>(null);

  /** The customer closed it — reported once, however they did it. */
  const reportClosed = useCallback(() => {
    if (!openedRef.current) return;
    openedRef.current = false;
    stopSheetWatchRef.current?.();
    stopSheetWatchRef.current = null;
    const closedTranId = tranIdRef.current;
    if (closedTranId !== null) closedListenerRef.current?.(closedTranId);
  }, []);

  const close = useCallback(() => {
    if (!openedRef.current) return;
    openedRef.current = false;
    stopSheetWatchRef.current?.();
    stopSheetWatchRef.current = null;
    // NOT closeCheckout(false): despite reading like "close without
    // asking", its false branch calls location.reload(), which would wipe
    // the receipt the poll just put on screen. See quietClose.
    const aba = abaPayway();
    if (aba) quietClose(aba, document);
  }, []);

  /** Shows ABA's popup for `tranId`. Only ever called once the plugin is
   *  ready (via the deferred checkout below). */
  const showCheckout = useCallback((tranId: string) => {
    const aba = abaPayway();
    const form = formRef.current;
    if (typeof aba?.checkout !== "function" || !form) {
      toast.error(translateNow(OPEN_FAILED));
      return;
    }
    form.action = `${window.location.origin}/pay/open`;
    // Not React-rendered inputs — see fillCheckoutForm for the re-render
    // that wiped the tranId before the plugin submitted.
    fillCheckoutForm<HTMLInputElement>(form, document, tranId);
    // ABA's own ✕ and close message would otherwise confirm() or reload
    // the Mini App — see installQuietClose.
    installQuietClose(aba, reportClosed, document);
    // ABA's "open the app" would navigate the Mini App to
    // abamobilebank:// (dropped on iOS, an "Oops" page on Android). Taken
    // away from the plugin and deliberately ignored: nothing here leaves
    // Telegram. (Plain `abapay_khqr` shows no such button anyway.)
    interceptOpenApp(
      window as unknown as MessageTarget,
      () => {},
      (height) => {
        frameHeightRef.current = height;
      },
      // The success screen's button (2026-11-11): close quietly instead of
      // the plugin reloading the Mini App at continue_success_url. Not a
      // customer close — the payment poll still shows the receipt.
      () => close(),
    );
    aba.checkout();
    openedRef.current = true;
    tranIdRef.current = tranId;
    // Phones: a tap on the drawer's background or a swipe down hides it
    // without calling closeCheckout — see watchSheetHidden.
    stopSheetWatchRef.current?.();
    const sheet = document.getElementById("aba_checkout_sheet");
    stopSheetWatchRef.current = sheet
      ? watchSheetHidden(sheet, reportClosed)
      : null;

    // On phones the plugin hard-sets the sheet to 400px ~1.3 s after
    // opening. When PayWay's page reported its real height sooner, that
    // overwrites it and the sheet is cut off — "Download QR" and the rest
    // out of reach (intermittent, on-device 2026-09-24). Put the real height
    // back once that timer has fired; a later report sizes itself as usual.
    window.setTimeout(() => {
      const height = frameHeightRef.current;
      if (
        openedRef.current &&
        height !== null &&
        typeof abaCheckoutSetSheetHeight === "function"
      ) {
        abaCheckoutSetSheetHeight(height);
      }
    }, SHEET_HEIGHT_FIX_MS);
  }, [reportClosed, close]);

  // PayWay loads our cancel_url / continue_success_url — app/pay/return —
  // inside its own iframe (its QR page's back arrow, 2026-11-10; its hosted
  // success screen's button, 2026-11-11), which posts the outcome up here.
  // Cancelled: the customer closing the popup — closed quietly (no
  // navigation, no reload), then reported like ABA's ✕. Done: just closed
  // quietly; the payment poll shows the receipt. Only from ABA's iframe, and
  // only for the checkout it is showing.
  useEffect(() => {
    if (!inApp) return;
    const onMessage = (event: MessageEvent) => {
      const result = checkoutReturnFrom(event.data);
      if (result === null || result.tranId !== tranIdRef.current) return;
      const frame = document.querySelector<HTMLIFrameElement>(
        'iframe[name="aba_webservice"]',
      );
      if (!frame || event.source !== frame.contentWindow) return;
      if (!openedRef.current) return;
      if (result.outcome === "done") {
        close();
        return;
      }
      const aba = abaPayway();
      reportClosed();
      if (aba) quietClose(aba, document);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [inApp, reportClosed, close]);

  // Never out of Telegram (user decision, 2026-09-24): a Pay tap before the
  // plugin is ready is held and shown once it is — see createDeferredCheckout.
  // Created on first use, from callbacks and effects only, never in render.
  const deferredRef = useRef<ReturnType<typeof createDeferredCheckout> | null>(
    null,
  );
  const deferred = useCallback(() => {
    deferredRef.current ??= createDeferredCheckout(showCheckout);
    return deferredRef.current;
  }, [showCheckout]);

  useEffect(() => {
    inAppRef.current = inApp;
  }, [inApp]);

  // The loader has run; AbaPayway appears ~1 s later (see above).
  useEffect(() => {
    if (!scriptReady) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (typeof abaPayway()?.checkout === "function") {
        window.clearInterval(timer);
        deferred().markReady();
      } else if (Date.now() - startedAt > READY_TIMEOUT_MS) {
        window.clearInterval(timer);
        failedRef.current = true;
        if (deferred().giveUp() !== null)
          toast.error(translateNow(OPEN_FAILED));
      }
    }, READY_POLL_MS);
    return () => window.clearInterval(timer);
  }, [scriptReady, deferred]);

  const open = useCallback(
    (tranId: string) => {
      // Outside Telegram there is no popup, and nothing here opens a
      // browser; if the plugin is known not to be coming, say so now.
      if (!inAppRef.current || failedRef.current) {
        toast.error(translateNow(OPEN_FAILED));
        return;
      }
      deferred().request(tranId);
    },
    [deferred],
  );

  const element = inApp ? (
    <>
      <Script
        src={PLUGIN_SRC}
        strategy="afterInteractive"
        // onReady, not onLoad: it also fires when this mounts again after a
        // client-side navigation, when the script has long since loaded.
        onReady={() => setScriptReady(true)}
        onError={() => {
          failedRef.current = true;
          if (deferred().giveUp() !== null)
            toast.error(translateNow(OPEN_FAILED));
        }}
      />
      {/* No children: its fields are written by fillCheckoutForm when the
       *  checkout opens, so no React re-render can reset them. */}
      <form
        ref={formRef}
        id="aba_merchant_request"
        method="GET"
        target="aba_webservice"
        hidden
      />
    </>
  ) : null;

  const onClosed = useCallback((listener: (tranId: string) => void) => {
    closedListenerRef.current = listener;
    return () => {
      if (closedListenerRef.current === listener)
        closedListenerRef.current = null;
    };
  }, []);

  return { inApp, phone, ios, open, close, onClosed, element };
}
