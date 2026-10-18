/** A phone number reduced to its digits, so "012 345 678", "012-345-678" and
 *  "012345678" compare equal — staff type numbers however the caller reads them. */
export function phoneDigits(value: string | null | undefined) {
  return (value ?? "").replace(/\D/g, "");
}
