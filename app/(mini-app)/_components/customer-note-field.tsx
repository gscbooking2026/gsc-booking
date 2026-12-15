"use client";

import { useI18n } from "../_i18n/provider";

/** Longest customer note the API accepts (lib/core/bookings.ts). */
const CUSTOMER_NOTE_MAX = 100;

/** The customer's optional note, on a new booking's payment step and on the
 *  Modify summary (2026-12-15). The counter sits on the label's line. */
export function CustomerNoteField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <label
          htmlFor="customer-note"
          className="text-[11px] font-bold uppercase tracking-wide text-[#6B685F]"
        >
          {t("book.note.label")}
        </label>
        <span className="shrink-0 text-[11px] text-[#8A8598] tabular-nums">
          {value.length}/{CUSTOMER_NOTE_MAX}
        </span>
      </div>
      <textarea
        id="customer-note"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={CUSTOMER_NOTE_MAX}
        rows={3}
        placeholder={t("book.note.placeholder")}
        className="card-shadow block w-full scroll-mb-40 resize-none rounded-2xl border border-[#E1DDD3] bg-white px-4 py-3 text-[13px] text-[#16151F] placeholder:text-[#8A8598] focus:outline-none"
      />
    </>
  );
}
