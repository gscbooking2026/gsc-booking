/**
 * Turns a stored enum value into something readable — "confirmed" → "Confirmed",
 * "on_leave" → "On Leave". Statuses are stored lowercase-snake because that's
 * what the columns hold; nothing user-facing should show them that way.
 */
export function formatEnum(value: string | null | undefined): string {
  if (!value) return "—";
  return value
    .split("_")
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(" ");
}
