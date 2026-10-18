"use client";

import Script from "next/script";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  getWebApp,
  telegramScriptState,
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
        src="https://telegram.org/js/telegram-web-app.js"
        strategy="afterInteractive"
        onLoad={() => {
          telegramScriptState.status = "loaded";
          setWebApp(readWebApp());
        }}
        onError={(error) => {
          telegramScriptState.status = "error";
          telegramScriptState.error = String(error);
        }}
      />
      {children}
    </TelegramContext.Provider>
  );
}
