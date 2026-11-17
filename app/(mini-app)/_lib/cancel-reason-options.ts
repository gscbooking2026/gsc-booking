import { CANCEL_REASONS, type CancelReason } from "@/lib/cancel-reasons";
import { translate } from "../_i18n/translate";
import type { Lang, TextKey } from "../_i18n/types";

/** One key per reason, so adding a reason to CANCEL_REASONS fails to compile
 *  until it has a label. */
const REASON_KEYS: Record<CancelReason, TextKey> = {
  "Plans changed": "cancel.reasons.plansChanged",
  "Booked the wrong time": "cancel.reasons.wrongTime",
  "Weather or health": "cancel.reasons.weatherOrHealth",
  Other: "cancel.reasons.otherReason",
};

/** The cancel sheet's choices, in CANCEL_REASONS order. `value` is always the
 *  English enum the server validates and stores; only `label` is translated. */
export function cancelReasonOptions(lang: Lang): { value: CancelReason; label: string }[] {
  return CANCEL_REASONS.map((value) => ({ value, label: translate(lang, REASON_KEYS[value]) }));
}
