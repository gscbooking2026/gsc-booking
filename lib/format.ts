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

/**
 * Money is stored as NUMERIC(8,2) and Prisma serializes `Decimal` fields as a
 * trimmed string over the wire ("12.00" → "12", "45.50" → "45.5") — every
 * admin screen that interpolated that string directly inherited the
 * trimming. This always renders the full 2 decimal places with a `$` sign,
 * so no call site has to remember `.toFixed(2)` itself.
 *
 * Formatted through `Intl.NumberFormat` rather than by hand, which is what
 * adds the thousands separator: a hand-rolled `$${n.toFixed(2)}` renders a
 * credit top-up or a venue day total as "$1234.00", a string the eye has to
 * count digits in to read. Below $1,000 — nearly every figure in the product
 * — the output is byte-identical to what it replaced.
 *
 * The locale is pinned to en-US deliberately. This formats USD, the currency
 * the venue prices and settles in, and the runtime's own locale (a server in
 * any region, a customer's phone set to km-KH) must not be allowed to reorder
 * the symbol or swap the decimal separator underneath a price.
 */
const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatCurrency(value: string | number | null | undefined): string {
  const n = Number(value);
  if (value == null || !Number.isFinite(n)) return "—";
  return usdFormatter.format(n);
}

/** Same as `formatCurrency`, but for a value that can be positive or negative
 *  (a credit ledger entry) — the sign sits outside the `$` ("+$10.00",
 *  "-$45.50") rather than in front of it ("$-45.50"). Zero gets no sign. */
export function formatSignedCurrency(value: string | number | null | undefined): string {
  const n = Number(value);
  if (value == null || !Number.isFinite(n)) return "—";
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  return `${sign}${formatCurrency(Math.abs(n))}`;
}
