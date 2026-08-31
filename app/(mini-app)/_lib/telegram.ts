"use client";

/**
 * Thin wrapper over the Telegram WebApp SDK that `layout.tsx` loads.
 *
 * The API only cares about `initData` — the signed payload
 * lib/auth/customer-auth.ts verifies against the bot token. Everything else
 * here is chrome (viewport, haptics).
 */
interface TelegramWebApp {
  initData: string;
  initDataUnsafe?: { user?: { id: number; first_name?: string; username?: string } };
  colorScheme: "light" | "dark";
  ready(): void;
  expand(): void;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  HapticFeedback?: { impactOccurred(style: "light" | "medium" | "heavy"): void };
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

export function getTelegramFirstName(): string | null {
  return getWebApp()?.initDataUnsafe?.user?.first_name ?? null;
}

export function haptic(style: "light" | "medium" | "heavy" = "light"): void {
  getWebApp()?.HapticFeedback?.impactOccurred(style);
}
