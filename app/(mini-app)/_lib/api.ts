"use client";

import { getInitData } from "./telegram";

/**
 * The Mini App's fetcher. Same contract as lib/fetcher.ts, plus the Telegram
 * init payload every /api/customer/* handler authenticates on — which is why
 * the screens use this one and not the shared fetcher.
 */
export async function customerFetcher<T>(url: string): Promise<T> {
  const initData = getInitData();
  const res = await fetch(url, {
    headers: {
      "X-Mini-App-Request": "1",
      ...(initData ? { "X-Telegram-Init-Data": initData } : {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Request to ${url} failed (${res.status})`);
  }
  return res.json();
}

/** POST twin of `customerFetcher`, for booking and cancellation. */
export async function customerPost<T>(url: string, body?: unknown): Promise<T> {
  const initData = getInitData();
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Mini-App-Request": "1",
      ...(initData ? { "X-Telegram-Init-Data": initData } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Error(
      payload.error ?? `Request to ${url} failed (${res.status})`,
    );
  return payload;
}
