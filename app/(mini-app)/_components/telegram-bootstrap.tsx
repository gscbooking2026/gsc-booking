"use client";

import { useEffect } from "react";
import { getWebApp } from "../_lib/telegram";

/**
 * Tells Telegram the webview is ready and takes the full viewport. Round 6 is
 * light-theme only — dark-theme adaptation is an open question in
 * docs/TODOS.md — so the chrome is pinned to the light surface rather than
 * following the host's colorScheme.
 */
export function TelegramBootstrap() {
  useEffect(() => {
    const webApp = getWebApp();
    if (!webApp) return; // opened in a plain browser tab during development
    webApp.ready();
    webApp.expand();
    webApp.setHeaderColor("#F5F6F8");
    webApp.setBackgroundColor("#F5F6F8");
  }, []);

  return null;
}
