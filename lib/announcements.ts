// Announcements (2026-11-27): the rules shared by Settings › Announcements,
// the API routes and Mini App Home. Imports nothing server-only.

import { venueMinuteISO } from "@/lib/time";

export type AnnouncementStatus = "showing" | "not_yet" | "ended" | "off";

export const ANNOUNCEMENT_STATUS_LABEL: Record<AnnouncementStatus, string> = {
  showing: "Active",
  not_yet: "Not yet",
  ended: "Ended",
  off: "Off",
};

/**
 * Why an announcement is or isn't on Home now. `validFrom`, `validTo` and
 * `nowVenue` are venue wall clock to the minute, `YYYY-MM-DDTHH:MM`
 * (`venueMinuteISO()`), and both end minutes are included: valid to 18:00
 * still shows at 18:00 and has ended at 18:01. Off wins over the dates — a
 * switched-off announcement isn't "ended", it's off.
 */
export function announcementStatus(
  a: { isActive: boolean; validFrom: string | null; validTo: string | null },
  nowVenue: string,
): AnnouncementStatus {
  if (!a.isActive) return "off";
  // Same shape, so they sort as text.
  if (a.validFrom && a.validFrom > nowVenue) return "not_yet";
  if (a.validTo && a.validTo < nowVenue) return "ended";
  return "showing";
}

/** One text in both languages. English is the fallback, so Khmer may be null. */
export type Localized = { en: string | null; km: string | null };

/** True for nothing, spaces, or zero-width spaces — Khmer keyboards type
 *  U+200B for Space, and neither `trim()` nor `\s` counts it as blank. */
export function isBlankText(text: string | null | undefined): boolean {
  return !text || text.replace(/[\s\u200B]/g, "") === "";
}

/** Khmer when asked for and not blank, else English; null when there's neither. */
export function localized(text: Localized, lang: "en" | "km"): string | null {
  if (lang === "km" && !isBlankText(text.km)) return text.km;
  return isBlankText(text.en) ? null : text.en;
}

/** The venue's `YYYY-MM-DDTHH:MM` for a saved valid-from / valid-to: a Date,
 *  or the ISO string it turns into over JSON. */
export function toVenueMinute(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return venueMinuteISO(typeof value === "string" ? new Date(value) : value);
}
