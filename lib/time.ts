/** Converts an "HH:MM" input value to a Date Prisma can write to a @db.Time column. */
export function hhmmToDate(hhmm: string): Date {
  return new Date(`1970-01-01T${hhmm}:00.000Z`);
}

/** Converts a @db.Time column's value (or ISO string) back to "HH:MM" for a time input. */
export function dateToHHMM(value: Date | string): string {
  const iso = typeof value === "string" ? value : value.toISOString();
  return iso.slice(11, 16);
}

/** Converts "18:00" to "6:00 PM" for display. */
export function hhmmTo12Hour(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const meridiem = h < 12 ? "AM" : "PM";
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display}:${m.toString().padStart(2, "0")} ${meridiem}`;
}

/** Formats a timestamp for a "Created At" / "Updated At" table column. */
export function dateToShortDate(value: Date | string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
