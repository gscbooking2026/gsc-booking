"use client";

/**
 * Thin wrapper over the Telegram WebApp SDK that `layout.tsx` loads.
 *
 * The API only cares about `initData` — the signed payload
 * lib/auth/customer-auth.ts verifies against the bot token. Everything else
 * here is chrome (viewport, haptics).
 */
export const TELEGRAM_SDK_URL = "https://telegram.org/js/telegram-web-app.js";

export interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  language_code?: string;
}

export interface TelegramWebApp {
  initData: string;
  initDataUnsafe?: { user?: TelegramUser };
  colorScheme: "light" | "dark";
  platform?: string;
  version?: string;
  ready(): void;
  expand(): void;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  HapticFeedback?: {
    impactOccurred(style: "light" | "medium" | "heavy"): void;
    notificationOccurred?(type: "error" | "success" | "warning"): void;
  };
  /** Opens an http/https link outside the Mini App's WebView. Optional
   *  because older Telegram clients (pre Bot API 6.1) do not define it —
   *  `openExternal` below falls back rather than throwing. */
  openLink?(url: string, options?: { try_instant_view?: boolean }): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export function getWebApp(): TelegramWebApp | undefined {
  return typeof window === "undefined" ? undefined : window.Telegram?.WebApp;
}

/** The signed init payload, or null when opened outside Telegram. */
export function getInitData(): string | null {
  return getWebApp()?.initData || null;
}

/** initDataUnsafe is unsigned — fine for display (avatar, username), never for auth. */
export function getTelegramUser(): TelegramUser | null {
  return getWebApp()?.initDataUnsafe?.user ?? null;
}

export function haptic(style: "light" | "medium" | "heavy" = "light"): void {
  getWebApp()?.HapticFeedback?.impactOccurred(style);
}

/** Telegram's "it worked" buzz — for a moment worth celebrating (a top-up
 *  landing), not every tap. */
export function hapticSuccess(): void {
  getWebApp()?.HapticFeedback?.notificationOccurred?.("success");
}

/** Set by the <Script> tag's onLoad/onError in TelegramProvider, so a broken
 *  launch context can be told apart from a broken script load if needed. */
export const telegramScriptState: {
  status: "pending" | "loaded" | "error";
  error?: string;
} = { status: "pending" };

/** How long a request waits for the SDK before going out without initData —
 *  the session cookie may still carry it, and a stalled telegram.org must
 *  not leave the app on its skeleton forever. */
const SDK_WAIT_LIMIT_MS = 4000;

let resolveSdkSettled: () => void = () => {};
const sdkSettled = new Promise<void>((resolve) => {
  resolveSdkSettled = resolve;
});

/** Called from the <Script> tag's onLoad/onError in TelegramProvider. */
export function settleTelegramScript(
  status: "loaded" | "error",
  error?: string,
): void {
  telegramScriptState.status = status;
  telegramScriptState.error = error;
  resolveSdkSettled();
}

/**
 * Resolves once the SDK has loaded (or failed). Every /api/customer/* request
 * awaits this first: SWR fires its fetches during hydration, before the
 * afterInteractive SDK has run, so without the wait a customer with no
 * session cookie (first open, or the 24h cookie lapsed) sent no initData,
 * got a 401 on every call, and sat on the skeleton through SWR's 5–10s
 * error-retry backoff.
 */
export function whenTelegramReady(): Promise<void> {
  if (typeof window === "undefined" || getWebApp()?.initData) {
    return Promise.resolve();
  }
  return Promise.race([
    sdkSettled,
    new Promise<void>((resolve) => setTimeout(resolve, SDK_WAIT_LIMIT_MS)),
  ]);
}

/**
 * Opens an external URL from inside the Mini App.
 *
 * `WebApp.openLink` rather than `window.location`/`window.open`: Telegram's
 * WebView silently drops navigations it did not sanction, so a plain
 * navigation here does nothing at all on a real device — no error, no tab.
 *
 * http/https ONLY. A custom scheme (ABA's `abamobilebank://`) is dropped by
 * Telegram whether it arrives by script, by `window.open`, or by a tapped
 * anchor — all three were tried on-device and none launched the app. The way
 * out is to open an https page *outside* the WebView and let that page,
 * running in an ordinary browser, fire the scheme itself.
 */
export function openExternal(url: string): void {
  const webApp = getWebApp();
  if (webApp?.openLink) {
    webApp.openLink(url);
    return;
  }
  // Outside Telegram (a plain browser tab, or a client too old to define
  // openLink) an ordinary new tab is both available and correct.
  window.open(url, "_blank", "noopener,noreferrer");
}
