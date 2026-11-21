import { formatDurationMinutes } from "@/lib/time";
import type { Lang } from "./types";

export const KM_MONTHS: readonly string[] = [
  "មករា", "កុម្ភៈ", "មីនា", "មេសា", "ឧសភា", "មិថុនា",
  "កក្កដា", "សីហា", "កញ្ញា", "តុលា", "វិច្ឆិកា", "ធ្នូ",
];

const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EN_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Splits "YYYY-MM-DD". The weekday comes from a UTC date, so the server's or
 *  phone's timezone can never shift the day. */
function parts(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  return { y, m, d, weekday: EN_WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] };
}

const monthName = (m: number, lang: Lang) => (lang === "km" ? KM_MONTHS : EN_MONTHS)[m - 1];

/** "Sat" — English in both languages. */
export function weekdayShort(ymd: string): string {
  return parts(ymd).weekday;
}

/** "Sat, Oct 24" / "Sat, 24 តុលា"; with `year`, ", 2026" / " 2026" follows. */
export function formatShortDate(ymd: string, lang: Lang, opts?: { year?: boolean }): string {
  const { y, m, d, weekday } = parts(ymd);
  if (lang === "km") return `${weekday}, ${d} ${monthName(m, lang)}${opts?.year ? ` ${y}` : ""}`;
  return `${weekday}, ${monthName(m, lang)} ${d}${opts?.year ? `, ${y}` : ""}`;
}

/** "Oct 25" / "25 តុលា". */
export function formatMonthDay(ymd: string, lang: Lang): string {
  const { m, d } = parts(ymd);
  return lang === "km" ? `${d} ${monthName(m, lang)}` : `${monthName(m, lang)} ${d}`;
}

/** The ticket's Date row: "Thu, Oct 01, 2026" / "Thu, 01 តុលា 2026". */
export function formatTicketDate(ymd: string, lang: Lang): string {
  const { y, m, d, weekday } = parts(ymd);
  const dd = String(d).padStart(2, "0");
  if (lang === "km") return `${weekday}, ${dd} ${monthName(m, lang)} ${y}`;
  return `${weekday}, ${monthName(m, lang)} ${dd}, ${y}`;
}

/** "1h 30m" / "1 ម៉ោង 30 នាទី". */
/** "1 hour", "1.5 hours" / "1.5 ម៉ោង" — the Duration rows on the summary and
 *  the ticket (2026-11-21). */
export function formatDurationHours(minutes: number, lang: Lang): string {
  const hours = minutes / 60;
  if (lang === "en") return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `${hours} ម៉ោង`;
}

export function formatDuration(minutes: number, lang: Lang): string {
  if (lang === "en") return formatDurationMinutes(minutes);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} នាទី`;
  if (m === 0) return `${h} ម៉ោង`;
  return `${h} ម៉ោង ${m} នាទី`;
}
