"use client";

import type { SWRConfiguration } from "swr";
import { getInitData, whenTelegramReady } from "./telegram";

/**
 * SWR options for the booking lists (My Bookings, the ticket, Modify): read
 * again on every mount and whenever the Mini App comes back to the front —
 * SWR's focus revalidation listens to `visibilitychange` and `focus`. These
 * are SWR's defaults, set explicitly (2026-11-12) so a booking changed or
 * paid elsewhere can't leave a stale card or a dead Modify button behind.
 */
export const LIVE_BOOKINGS = {
  revalidateOnMount: true,
  revalidateOnFocus: true,
  revalidateOnReconnect: true,
} satisfies SWRConfiguration;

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

/**
 * `customerPost`, but synchronous — iPhone's Pay only (2026-11-12).
 *
 * iOS's WebView lets `window.open` reach another app (Telegram's "Open
 * link?") only while the tap that asked for it is still being handled. A
 * normal `await` ends that tap before Pay's answer — and ABA's app link —
 * comes back, so the open was silently dropped. A synchronous request keeps
 * the caller inside the tap, so the link it returns can still be opened
 * from it. The screen is frozen for the request's length (~1.5 s); kept to
 * iPhone for that reason. No `whenTelegramReady` wait either — an await
 * would end the tap; by Pay, Telegram is long ready.
 */
export function customerPostSync<T>(url: string, body?: unknown): T {
  const initData = getInitData();
  const xhr = new XMLHttpRequest();
  xhr.open("POST", url, false);
  xhr.setRequestHeader("Content-Type", "application/json");
  xhr.setRequestHeader("X-Mini-App-Request", "1");
  if (initData) xhr.setRequestHeader("X-Telegram-Init-Data", initData);
  xhr.send(body === undefined ? null : JSON.stringify(body));
  let payload: { error?: string } & Record<string, unknown> = {};
  try {
    payload = JSON.parse(xhr.responseText);
  } catch {
    // Not JSON — the fallback message below.
  }
  if (xhr.status < 200 || xhr.status >= 300)
    throw new CustomerFetchError(
      payload.error ?? `Request to ${url} failed (${xhr.status})`,
      xhr.status,
      payload.error != null,
      url,
    );
  return payload as T;
}

/** Long enough for the screen to show the loading Pay just set, well inside
 *  the 1 s WebKit carries a tap through a timer. */
const PAINT_FIRST_MS = 100;

/**
 * iPhone's Pay (2026-11-12): `customerPostSync` without the dead tap. The
 * request waits PAINT_FIRST_MS in a timer so the loading shows first —
 * WebKit still counts a timer that short as part of the tap — then runs
 * synchronously, and `inTap` gets the answer while the tap is still on
 * (that is where the ABA app is opened). Resolves with the answer.
 */
export function customerPostInTap<T>(
  url: string,
  body: unknown,
  inTap: (res: T) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    window.setTimeout(() => {
      try {
        const res = customerPostSync<T>(url, body);
        inTap(res);
        resolve(res);
      } catch (e) {
        reject(e);
      }
    }, PAINT_FIRST_MS);
  });
}
