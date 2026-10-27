"use client";

import { getInitData, whenTelegramReady } from "./telegram";

/** Thrown by `customerFetcher` for a non-2xx response — `status` is what
 *  lets a caller (topup-sheet.tsx's poll, notably) tell "the server answered
 *  with a definitive error" apart from "the request never got an answer at
 *  all" (a plain thrown `Error`/`TypeError` from `fetch` itself, which never
 *  carries a status). */
export class CustomerFetchError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** False for our own "Request to … failed" fallback, which the Mini App
     *  translates; true for text the server sent, shown as-is. */
    readonly fromServer: boolean = true,
    /** The request URL, kept for the translated fallback. */
    readonly url?: string,
  ) {
    super(message);
    this.name = "CustomerFetchError";
  }
}

/**
 * The Mini App's fetcher. Same contract as lib/fetcher.ts, plus the Telegram
 * init payload every /api/customer/* handler authenticates on — which is why
 * the screens use this one and not the shared fetcher.
 */
export async function customerFetcher<T>(url: string): Promise<T> {
  await whenTelegramReady();
  const initData = getInitData();
  const res = await fetch(url, {
    headers: {
      "X-Mini-App-Request": "1",
      ...(initData ? { "X-Telegram-Init-Data": initData } : {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new CustomerFetchError(
      body.error ?? `Request to ${url} failed (${res.status})`,
      res.status,
      body.error != null,
      url,
    );
  }
  return res.json();
}

/** POST twin of `customerFetcher`, for booking and cancellation. Throws
 *  `CustomerFetchError` the same way. */
export async function customerPost<T>(url: string, body?: unknown): Promise<T> {
  await whenTelegramReady();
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
  // CustomerFetchError, like the GET twin: the booking screen tells a 409
  // (court taken) apart by `status`, and `shouldRetryAbandon` stops retrying
  // on a 4xx — neither can read a status off a plain Error.
  if (!res.ok)
    throw new CustomerFetchError(
      payload.error ?? `Request to ${url} failed (${res.status})`,
      res.status,
      payload.error != null,
      url,
    );
  return payload;
}
