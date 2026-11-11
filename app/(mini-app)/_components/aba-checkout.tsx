"use client";

/**
 * The pure, node-testable pieces of the ABA checkout hand-off, shared by the
 * booking wizard and the top-up flow (the popup itself lives in
 * aba-popup-checkout.tsx).
 *
 * No KHQR of ours: both flows show PayWay's checkout page, where the QR is
 * ABA's to draw — inside ABA's own popup in Telegram (modal on desktop,
 * bottom sheet on phones), or in a browser via /pay/open outside Telegram.
 */

/**
 * The one payment option the Mini App asks PayWay for: `abapay_khqr`
 * (user decision, 2026-09-24).
 *
 * PayWay answers it by redirecting to its hosted KHQR page, recorded as
 * `checkout_qr_url` — the page shown inside ABA's popup (modal on desktop,
 * bottom sheet on phones). It returns no `abapay_deeplink` (spike,
 * 2026-09-24), so /pay/open's iPhone "Open ABA app" page never triggers and
 * phones pay from the QR. `abapay_khqr_deeplink` is the option that returns
 * one. Card payments (`cards`) were declined for this product: KHQR only.
 */
export const ABA_PAYMENT_OPTION = "abapay_khqr" as const;

/** The phone option (2026-11-10): PayWay answers it with `abapay_deeplink`,
 *  which the "Choose way to pay" page opens straight into the ABA app. */
export const ABA_DEEPLINK_PAYMENT_OPTION = "abapay_khqr_deeplink" as const;

/**
 * Which option to ask PayWay for (2026-11-10): phones get the deeplink option
 * and our own "Choose way to pay" page; desktop/web keeps ABA's popup with
 * the QR to scan — a deeplink is useless on a computer.
 */
export function paymentOptionFor(
  phone: boolean,
): typeof ABA_PAYMENT_OPTION | typeof ABA_DEEPLINK_PAYMENT_OPTION {
  return phone ? ABA_DEEPLINK_PAYMENT_OPTION : ABA_PAYMENT_OPTION;
}

/** Only ever hand ABA's own scheme to `window.open` — never whatever string a
 *  response happened to carry. */
export function isAbaDeeplink(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("abamobilebank://");
}

/**
 * Opens the ABA app on the payment (2026-11-10). Must run from the
 * customer's own tap.
 *
 * `window.open(deeplink, "_blank")` is the one method proven inside Telegram
 * (spike, 2026-10-07): Telegram asks "Open link?" on iOS, then ABA opens on
 * both iOS and Android. `location.href` and a tapped `<a>` do nothing on iOS
 * and show an "Oops" page on Android; `WebApp.openLink` throws
 * `WebAppTgUrlInvalid`. Returns whether it tried.
 */
/** How long the Mini App may stay in front after the ABA KHQR tap before the
 *  ABA app counts as not opened (2026-11-10). Long enough for Telegram's
 *  "Open link?" on iPhone to be answered by most customers. */
export const ABA_APP_OPEN_TIMEOUT_MS = 3_000;

/** What `watchAppOpen` listens on — `document` and `window`, faked in tests. */
type EventSourceLike = {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};

/**
 * Calls `onNotOpened` if the Mini App is still in front `timeoutMs` after the
 * ABA KHQR tap (user decision, 2026-11-10: then show ABA's QR page instead).
 *
 * A page can't ask whether another app opened; it can only notice that it
 * went to the background. ABA opening hides the WebView (`visibilitychange`,
 * `pagehide`) or at least takes focus from it (`blur`); any of those cancels
 * the fallback. No ABA app, or the link refused, and none of them fires.
 * Exactly one of `onOpened` / `onNotOpened` is called, unless cancelled.
 * Returns a cancel, for unmount or a second tap.
 */
export function watchAppOpen({
  doc,
  win,
  onNotOpened,
  onOpened,
  timeoutMs = ABA_APP_OPEN_TIMEOUT_MS,
}: {
  doc: EventSourceLike;
  win: EventSourceLike;
  onNotOpened: () => void;
  /** ABA took the screen — the page stops its loading (2026-11-10). */
  onOpened?: () => void;
  timeoutMs?: number;
}): () => void {
  let done = false;
  // Any of the three means the Mini App lost the screen — ABA opened.
  const left = () => {
    if (done) return;
    stop();
    onOpened?.();
  };
  const stop = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    doc.removeEventListener("visibilitychange", left);
    win.removeEventListener("pagehide", left);
    win.removeEventListener("blur", left);
  };
  const timer = setTimeout(() => {
    if (done) return;
    stop();
    onNotOpened();
  }, timeoutMs);
  doc.addEventListener("visibilitychange", left);
  win.addEventListener("pagehide", left);
  win.addEventListener("blur", left);
  return stop;
}

export function openAbaApp(
  deeplink: string,
  opener: (url: string, target: string) => unknown = (url, target) =>
    window.open(url, target),
): boolean {
  if (!isAbaDeeplink(deeplink)) return false;
  opener(deeplink, "_blank");
  return true;
}

/** Telegram `WebApp.platform` values for its phone clients. */
const PHONE_PLATFORMS: ReadonlySet<string> = new Set([
  "ios",
  "android",
  "android_x",
]);

/** …and for its desktop and web clients. */
const DESKTOP_PLATFORMS: ReadonlySet<string> = new Set([
  "tdesktop",
  "macos",
  "weba",
  "webk",
  "unigram",
]);

/**
 * Whether this Telegram client pays inside the Mini App, in ABA's own
 * checkout popup (see aba-popup-checkout.tsx): a modal on desktop/web, ABA's
 * bottom sheet on phones (user decision, 2026-09-24).
 *
 * An allow-list: an unrecognised client, or no Telegram at all
 * (`undefined`), gets the external hand-off that works everywhere.
 */
export function usesInAppCheckout(platform: string | undefined): boolean {
  return (
    platform !== undefined &&
    (DESKTOP_PLATFORMS.has(platform) || PHONE_PLATFORMS.has(platform))
  );
}

/**
 * Whether this is a phone client — one that can't scan the QR it is
 * showing, and so needs ABA's in-sheet app button (intercepted in
 * aba-popup-checkout.tsx) rather than "Scan the QR code…" copy.
 */
export function isPhonePlatform(platform: string | undefined): boolean {
  return platform !== undefined && PHONE_PLATFORMS.has(platform);
}

/**
 * The https URL that leads out of the Mini App to ABA's checkout.
 *
 * `origin` is a parameter rather than something read off `window` in here so
 * this stays a pure function the test suite can pin (this repo's vitest runs
 * a "node" environment with no jsdom). Both of its properties are
 * load-bearing and neither is obvious from the string: `openLink` rejects a
 * relative URL, and `tranId` is interpolated into a query string.
 */
export function checkoutBridgeUrl(origin: string, tranId: string): string {
  return `${origin}/pay/open?tranId=${encodeURIComponent(tranId)}`;
}
