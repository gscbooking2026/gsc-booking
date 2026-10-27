import { CustomerFetchError } from "../_lib/api";
import type { Lang, TextKey, Vars } from "./types";

/** A message held in state: a dictionary key (translated when rendered, so a
 *  language switch updates it) or text that is shown exactly as received.
 *  `enRaw` is untranslated English text (a browser network error) that
 *  English shows in place of the key, as it did before Khmer existed. */
export type UiMessage = { key: TextKey; vars?: Vars; enRaw?: string } | { raw: string };

/** What to show for a failed request. Server text is shown as-is; our own
 *  "Request to … failed" fallback is translated; a browser error ("Failed to
 *  fetch") stays English in English and is the `fallback` in Khmer; `fallback`
 *  also covers non-Errors and an empty message. */
export function messageFromError(e: unknown, fallback: TextKey): UiMessage {
  if (e instanceof CustomerFetchError && !e.fromServer) {
    return { key: "errors.requestFailed", vars: { url: e.url ?? "", status: e.status } };
  }
  if (!(e instanceof Error) || !e.message) return { key: fallback };
  if (e instanceof CustomerFetchError) return { raw: e.message };
  return { key: fallback, enRaw: e.message };
}

export function messageText(m: UiMessage, lang: Lang, t: (key: TextKey, vars?: Vars) => string): string {
  if ("raw" in m) return m.raw;
  if (lang === "en" && m.enRaw) return m.enRaw;
  return t(m.key, m.vars);
}
