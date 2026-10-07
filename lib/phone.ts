/** A phone number reduced to its digits, so "012 345 678", "012-345-678" and
 *  "012345678" compare equal — staff type numbers however the caller reads them. */
export function phoneDigits(value: string | null | undefined) {
  return (value ?? "").replace(/\D/g, "");
}

/** Shortest digit run that counts as a full number when checking a new
 *  customer's phone against the ones already on file. */
export const MIN_PHONE_MATCH_DIGITS = 6;

/** Same number, ignoring spacing and punctuation — the duplicate check behind
 *  the walk-in drawer's quick add. Too-short input never matches. */
export function samePhone(a: string | null | undefined, b: string | null | undefined) {
  const da = phoneDigits(a);
  return da.length >= MIN_PHONE_MATCH_DIGITS && da === phoneDigits(b);
}
