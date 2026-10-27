"use client";

import { useI18n } from "../_i18n/provider";

/** A label/amount line of a summary card. `hint` rides inline after the
 *  amount — for the consequence of a figure rather than the figure itself
 *  ("$5.00 left" after a credits deduction). Same line, so the row keeps its
 *  rhythm, but set in the regular weight and the secondary colour so the two
 *  numbers don't read as equally important.
 *
 *  The hint is `text-secondary`, NOT `text-tertiary` (#8A8598): tertiary
 *  measures 3.57:1 on white, under the 4.5:1 WCAG AA floor for text this
 *  size, and this hint is a figure about the customer's own money — not
 *  decoration. Weight and colour already separate it from the bold amount
 *  without taking it below legibility.
 *
 *  `tabular-nums` on the amount column so the digits are fixed-width: a
 *  right-aligned stack of prices only reads as a column you can add up if
 *  the decimal points line up, and Inter's proportional figures don't.
 *
 *  `struck` renders the amount with a line through it, for a figure that has
 *  been taken off rather than added on. The rule it must not break: a line
 *  through text is pure styling, and no screen reader announces it — so the
 *  struck figure is hidden from assistive tech and a spoken "minus $15.00"
 *  is emitted in its place. Sighted readers get the line, everyone else gets
 *  the word, and neither is left to infer a deduction from a visual effect
 *  alone. */
export function SummaryRow({
  label,
  value,
  hint,
  struck,
}: {
  label: string;
  value: string;
  hint?: string;
  struck?: boolean;
}) {
  const { t } = useI18n();
  return (
    // Khmer: a grid, so the label gets its full width before the value wraps.
    // In the flex row both shrink, and Khmer's dictionary line-breaking split
    // short labels like មូលហេតុ mid-word beside a long value.
    <div className="flex items-baseline justify-between gap-3 text-[13px] km:grid km:grid-cols-[auto_1fr]">
      <span className="text-[#6B685F]">{label}</span>
      <span className="text-right font-bold text-[#16151F] tabular-nums">
        {struck ? (
          <>
            <span aria-hidden="true" className="line-through decoration-1">
              {value}
            </span>
            <span className="sr-only">{t("home.minus", { value })}</span>
          </>
        ) : (
          value
        )}
        {hint ? (
          <span className="ml-1.5 font-normal text-[#6B685F]">{hint}</span>
        ) : null}
      </span>
    </div>
  );
}
