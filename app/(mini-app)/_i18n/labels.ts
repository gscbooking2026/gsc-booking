import { formatEnum } from "@/lib/format";
import { translate } from "./translate";
import type { Lang, TextKey } from "./types";

const STATUS_CODES = new Set([
  "pending",
  "unpaid",
  "paid",
  "completed",
  "cancelled",
  "expired",
  "failed",
  "refunded",
]);

/** A booking or payment status by its raw code. Unknown codes read as today. */
export function statusLabel(lang: Lang, code: string): string {
  if (!STATUS_CODES.has(code)) return formatEnum(code);
  return translate(lang, `status.${code}` as TextKey);
}

const METHOD_KEYS: Record<string, TextKey> = {
  credits: "common.credit",
  cash: "common.cash",
};

/** A payment method by its raw code. KHQR is a name, never translated. */
export function paymentMethodLabel(lang: Lang, code: string): string {
  if (code === "khqr") return "ABA KHQR";
  const key = METHOD_KEYS[code];
  return key ? translate(lang, key) : code;
}
