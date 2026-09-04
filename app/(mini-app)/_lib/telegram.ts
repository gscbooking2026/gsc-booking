"use client";

/**
 * Thin wrapper over the Telegram WebApp SDK that `layout.tsx` loads.
 *
 * The API only cares about `initData` — the signed payload
 * lib/auth/customer-auth.ts verifies against the bot token. Everything else
 * here is chrome (viewport, haptics).
 */
export interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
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
  };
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

/** Set by the <Script> tag's onLoad/onError in TelegramProvider, so a broken
 *  launch context can be told apart from a broken script load if needed. */
export const telegramScriptState: {
  status: "pending" | "loaded" | "error";
  error?: string;
} = { status: "pending" };
