"use client";

import Script from "next/script";
import { preload } from "react-dom";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  getWebApp,
  settleTelegramScript,
  TELEGRAM_SDK_URL,
  type TelegramUser,
  type TelegramWebApp,
} from "../_lib/telegram";

interface TelegramContextValue {
  isTelegram: boolean;
  webApp: TelegramWebApp | null;
  user: TelegramUser | null;
  initData: string | null;
}

const TelegramContext = createContext<TelegramContextValue>({
  isTelegram: false,
  webApp: null,
  user: null,
  initData: null,
});

export function useTelegram(): TelegramContextValue {
  return useContext(TelegramContext);
}

/** Only trust a WebApp once it has real initData — a bare script load in a
 *  plain browser tab still defines window.Telegram.WebApp, just inert. */
function readWebApp(): TelegramWebApp | null {
  const webApp = getWebApp();
  return webApp && webApp.initData ? webApp : null;
}

/**
 * Loads the Telegram WebApp SDK and exposes it through `useTelegram()`.
 *
 * `webApp` lives in state, set from the script's own onLoad — reading
 * `window.Telegram.WebApp` directly during render (the previous approach)
 * raced the async script load: whichever render happened to run first won,
 * so the user showed up only when timing happened to line up.
 */
export function TelegramProvider({ children }: { children: ReactNode }) {
  // The <Script> below only starts its download after hydration. Preloading
  // it during render puts a <link rel="preload"> in the server HTML's <head>,
  // so the SDK downloads alongside the app's own JS and is cached by the time
  // the Script tag asks for it — the API calls waiting on it
  // (whenTelegramReady) and Telegram's loading placeholder (cleared by
  // webApp.ready()) both get out of the way sooner.
  preload(TELEGRAM_SDK_URL, { as: "script" });

  // Lazy initializer (not an effect) covers the case where the script had
  // already loaded before this component's first client render — the async
  // case is covered by the Script tag's onLoad below, which calls setWebApp
  // from a callback rather than an effect body.
  const [webApp, setWebApp] = useState<TelegramWebApp | null>(readWebApp);

  useEffect(() => {
    if (!webApp) return; // opened in a plain browser tab, or not ready yet
    webApp.ready();
    webApp.expand();
    webApp.setHeaderColor("#000000");
    // black color code for the background color to match the app's design
    webApp.setBackgroundColor("#000000");
  }, [webApp]);

  const value: TelegramContextValue = {
    isTelegram: !!webApp,
    webApp,
    user: webApp?.initDataUnsafe?.user ?? null,
    initData: webApp?.initData ?? null,
  };

  return (
    <TelegramContext.Provider value={value}>
      <Script
        src={TELEGRAM_SDK_URL}
        strategy="afterInteractive"
        onLoad={() => {
          settleTelegramScript("loaded");
          setWebApp(readWebApp());
        }}
        onError={(error) => {
          settleTelegramScript("error", String(error));
        }}
      />
      {children}
    </TelegramContext.Provider>
  );
}
