/**
 * "Sat 15 Nov 17:00–18:00" — a booking version's first slot day and hour
 * span, for the detail dialog's Versions section. Hours are half-hour slot
 * starts, so the session ends 30 minutes after the last one.
 */
export function versionWhen(v: {
  date: string | null;
  hours: string[];
}): string {
  const day = v.date
    ? new Date(`${v.date}T00:00:00Z`).toLocaleDateString("en-GB", {
        timeZone: "UTC",
        weekday: "short",
        day: "numeric",
        month: "short",
      })
    : "—";
  if (v.hours.length === 0) return day;
  const last = v.hours[v.hours.length - 1];
  const endMinutes =
    Number(last.slice(0, 2)) * 60 + Number(last.slice(3, 5)) + 30;
  const end = `${String(Math.floor(endMinutes / 60) % 24).padStart(2, "0")}:${String(endMinutes % 60).padStart(2, "0")}`;
  return `${day.replace(",", "")} ${v.hours[0]}–${end}`;
}
