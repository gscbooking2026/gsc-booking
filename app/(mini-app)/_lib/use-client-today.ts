"use client";

import { useSyncExternalStore } from "react";

/** "Today" in the viewer's own timezone, as YYYY-MM-DD. */
function todayLocal(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/** Nothing to subscribe to — the date is read once per render, not watched. */
const subscribe = () => () => {};

/**
 * Today's date on the client, and `null` while server-rendering.
 *
 * The booking screen's date strip starts at "today", which depends on the
 * viewer's timezone — the server's answer is a different day for anyone in
 * Cambodia, and rendering it during SSR is a hydration mismatch waiting for the
 * first user outside the server's timezone. `useSyncExternalStore` is how React
 * asks for a value that legitimately differs between server and client, so the
 * server renders the empty state and the client fills it in on hydration.
 */
export function useClientToday(): string | null {
  return useSyncExternalStore(subscribe, todayLocal, () => null);
}
