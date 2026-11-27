// Announcements (2026-11-27): the rules shared by Settings › Announcements,
// the API routes and Mini App Home. Imports nothing server-only.

export type AnnouncementStatus = "showing" | "not_yet" | "ended" | "off";

export const ANNOUNCEMENT_STATUS_LABEL: Record<AnnouncementStatus, string> = {
  showing: "Active",
  not_yet: "Not yet",
  ended: "Ended",
  off: "Off",
};

/**
 * Why an announcement is or isn't on Home today. Dates are `YYYY-MM-DD` whole
 * venue days, both inclusive; `todayISO` is `venueTodayISO()`. Off wins over
 * the dates — a switched-off announcement isn't "ended", it's off.
 */
export function announcementStatus(
  a: { isActive: boolean; validFrom: string | null; validTo: string | null },
  todayISO: string,
): AnnouncementStatus {
  if (!a.isActive) return "off";
  // ISO dates sort as text.
  if (a.validFrom && a.validFrom > todayISO) return "not_yet";
  if (a.validTo && a.validTo < todayISO) return "ended";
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

/** `YYYY-MM-DD` from what a `@db.Date` column holds (a UTC-midnight Date) or
 *  what it turns into over JSON (an ISO string). */
export function toDateISO(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return (typeof value === "string" ? value : value.toISOString()).slice(0, 10);
}
