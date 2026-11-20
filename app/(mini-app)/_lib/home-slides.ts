// Home hero slideshow (2026-11-20, ported from the 2026-10-14 work): the
// active banners from Settings › Banners, crossfading in order.

/** How long each banner shows before the next one fades in. */
export const HOME_SLIDE_INTERVAL_MS = 5000;

/** The slide `delta` steps away from `index`, wrapping around both ends. */
export function stepSlide(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}
