"use client";

import type { ReactNode } from "react";
import { useI18n } from "../_i18n/provider";
import { formatTicketDate } from "../_i18n/dates";
import type { Lang } from "../_i18n/types";
import { CourtArt } from "./court-art";

/** "Thu, Oct 01, 2026" — the ticket's Date row. */
export function ticketDate(day: string, lang: Lang): string {
  return formatTicketDate(day, lang);
}

/** A label/amount line in the ticket's money section, with an optional
 *  emphasised total row and an optional rule above it (`divided`) that
 *  starts a new group — e.g. Total under a Promo row. */
export function TicketRow({
  label,
  value,
  total,
  divided,
}: {
  label: string;
  value: string;
  total?: boolean;
  divided?: boolean;
}) {
  return (
    <div
      className={`flex items-baseline justify-between gap-3 ${divided ? "border-t border-[#E1DDD3] pt-2.5" : ""}`}
    >
      <span
        className={
          total
            ? "text-[14px] font-bold text-[#16151F]"
            : "text-[13px] text-[#6B685F]"
        }
      >
        {label}
      </span>
      <span
        className={`font-bold text-[#16151F] tabular-nums ${total ? "text-[16px]" : "text-[13px]"}`}
      >
        {value}
      </span>
    </div>
  );
}

/**
 * The success screen's receipt, laid out like a cinema ticket: the court art
 * and the session up top, a tear line, then the money and the booking ID.
 * Shared by a new booking ("You're booked!") and a change ("Booking updated")
 * so the two receipts can't drift apart. The money rows differ between the
 * two flows, so they come in as `children`.
 */
export function BookingTicket({
  branch,
  court,
  tag,
  date,
  time,
  duration,
  section,
  lineItems,
  bookingNo,
  footer,
  roomy,
  children,
}: {
  branch: string;
  court: string;
  /** Sport (or court type) chip under the title — omitted when unknown. */
  tag?: string | null;
  date: string;
  time: string;
  /** "1 hour", "1.5 hours" (2026-11-21). */
  duration: string;
  /** Heading over the line item ("Booking" / "Change"); omitted when unset. */
  section?: string;
  /** One row per court (2026-12-14) — a multi-court booking lists each. */
  lineItems: { label: string; value: ReactNode }[];
  /** One or more booking numbers, joined ("GSC-0971, GSC-0972") — each is
   *  shown on its own line (2026-12-14). */
  bookingNo: string;
  /** How it was paid — the grey strip at the bottom; omitted when nothing was. */
  footer?: string | null;
  /** About 10% taller — more breathing room, for the new-booking receipt
   *  (2026-10-01). */
  roomy?: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const pad = roomy ? "p-5" : "p-4";
  return (
    <div className="card-shadow mx-5 mt-4 rounded-2xl border border-[#E1DDD3] bg-white">
      <div className={`flex gap-3.5 ${pad}`}>
        <CourtArt branch={branch} court={court} className="w-[92px] shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-bold leading-tight km:leading-normal text-[#16151F]">
            {court === "—" ? t("bookings.ticket.yourCourt") : court}
          </p>
          {tag ? (
            <span className="mt-1.5 inline-block rounded-md border border-[#E1DDD3] px-2 py-0.5 text-[11px] font-semibold text-[#16151F]">
              {tag}
            </span>
          ) : null}
          <dl className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12.5px]">
            <dt className="text-[#6B685F]">{t("bookings.ticket.branch")}</dt>
            <dd className="truncate font-bold text-[#16151F]">{branch || "—"}</dd>
            <dt className="text-[#6B685F]">{t("bookings.ticket.date")}</dt>
            <dd className="font-bold text-[#16151F]">{date}</dd>
            <dt className="text-[#6B685F]">{t("bookings.ticket.time")}</dt>
            <dd className="font-bold text-[#16151F]">{time}</dd>
            <dt className="text-[#6B685F]">{t("bookings.ticket.duration")}</dt>
            <dd className="font-bold text-[#16151F]">{duration}</dd>
          </dl>
        </div>
      </div>

      {/* Ticket tear line — the notches are page-coloured half circles that
          bite into the card's edges. */}
      <div className="relative flex items-center" aria-hidden="true">
        <span className="absolute -left-2.5 h-5 w-5 rounded-full border border-[#E1DDD3] bg-[#F1EFEA] [clip-path:inset(0_0_0_50%)]" />
        <span className="mx-4 flex-1 border-t-2 border-dashed border-[#E1DDD3]" />
        <span className="absolute -right-2.5 h-5 w-5 rounded-full border border-[#E1DDD3] bg-[#F1EFEA] [clip-path:inset(0_50%_0_0)]" />
      </div>

      <div className={pad}>
        {section ? (
          <p className="text-[13px] font-semibold text-[#6B685F]">{section}</p>
        ) : null}
        <div className={`${section ? "mt-2.5" : ""} ${roomy ? "space-y-3 pb-4" : "space-y-2 pb-3"} border-b border-[#E1DDD3] text-[13px]`}>
          {lineItems.map((item, i) => (
            <div key={i} className="flex items-baseline justify-between gap-3">
              <span className="text-[#6B685F]">{item.label}</span>
              <span className="tabular-nums">{item.value}</span>
            </div>
          ))}
        </div>
        <div className={roomy ? "mt-4 space-y-3" : "mt-3 space-y-2"}>{children}</div>

        <div className={`${roomy ? "mt-8" : "mt-6"} text-center`}>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B685F]">
            {t("bookings.ticket.bookingId")}
          </p>
          <div className="mt-1 flex flex-col items-center">
            {bookingNo.split(", ").map((no) => (
              <p
                key={no}
                className="text-[24px] font-bold tracking-wide text-[#16151F] tabular-nums"
              >
                {no}
              </p>
            ))}
          </div>
        </div>
      </div>

      {footer ? (
        <div className="rounded-b-2xl border-t border-[#E1DDD3] bg-[#F7F6F2] py-3 text-center text-[12px] font-semibold text-[#6B685F]">
          {footer}
        </div>
      ) : null}
    </div>
  );
}
