"use client";

import type { Heading } from "./types";
import { useI18n } from "./provider";

/** A heading's parts in render order: before, the accent word, after. English
 *  joins non-empty parts with a space; Khmer writes none (see `Heading`).
 *  The space before the accent sits outside the accent span unless
 *  `gapInsideAccent` (ScreenHeader's markup), so each caller keeps the exact
 *  English markup it had before Khmer existed. */
export function HeadingText({
  heading,
  accentClassName = "brand-gradient-text",
  gapInsideAccent = false,
}: {
  heading: Heading;
  accentClassName?: string;
  gapInsideAccent?: boolean;
}) {
  const { lang } = useI18n();
  const gap = lang === "en" ? " " : "";
  const accentGap = heading.before && heading.accent ? gap : "";
  return (
    <>
      {gapInsideAccent ? heading.before : `${heading.before}${accentGap}`}
      {heading.accent ? (
        <span className={accentClassName}>
          {gapInsideAccent ? accentGap : ""}
          {heading.accent}
        </span>
      ) : null}
      {heading.after ? `${gap}${heading.after}` : null}
    </>
  );
}
