/** A phone number reduced to its digits, so "012 345 678", "012-345-678" and
 *  "012345678" compare equal — staff type numbers however the caller reads them. */
export function phoneDigits(value: string | null | undefined) {
  return (value ?? "").replace(/\D/g, "");
}

/**
 * A Cambodian number with its middle hidden, for screens anyone can read — the
 * venue TV. "012 345 678", "+855 12 345 678" and "855973456789" become
 * "012 *** 678" / "097 *** 789": the operator prefix and last three digits stay,
 * so staff can still tell customers apart, and the star count is fixed so the
 * number's length doesn't show either. Null when there's no number.
 */
export function maskPhone(value: string | null | undefined) {
  let digits = phoneDigits(value);
  if (!digits) return null;
  // +855 / 855 is the country code standing in for the leading 0.
  if (digits.startsWith("855") && digits.length >= 11) digits = `0${digits.slice(3)}`;
  if (digits.length < 7) return `***${digits.slice(-2)}`;
  return `${digits.slice(0, 3)} *** ${digits.slice(-3)}`;
}
