"use client";

import { useState } from "react";
import { format, parseISO } from "date-fns";
import { map, sumBy } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { CalendarIcon, ChevronDownIcon, Printer, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { PopoverRootChangeEventDetails } from "@base-ui/react/popover";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fetcher } from "@/lib/fetcher";
import { DATE_RANGE_PRESETS, matchingPreset, presetRange, type DateRangePresetKey } from "@/lib/date-range";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/lib/format";
import { hhmmTo12Hour, minutesToHHMM, venueTodayISO } from "@/lib/time";
import { reportRangeError, type ReportRange } from "@/lib/core/daily-sales-range";

type Branch = { id: string; name: string };
type Line = { label: string; count?: number; unit?: "h"; amount: number };
type Report = {
  branchName: string | null;
  reportFrom: string;
  reportTo: string;
  summary: {
    courtBooking: { hours: number; amount: number };
    addOns: number;
    grossSale: number;
    discount: number;
    netSale: number;
    netCourtBooking: number;
    netAddOns: number;
    bookings: number;
    averageBooking: number;
    numberOfBookings: number;
    cancelled: { count: number; amount: number };
    topUp: { count: number; amount: number };
    firstBookingNo: string | null;
    lastBookingNo: string | null;
  };
  saleReport: Line[];
  discountReport: Line[];
  sourceReport: Line[];
  courtItems: Line[];
  addOnItems: Line[];
};

// Venue time, not the browser's.
const PRINTED_AT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Phnom_Penh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

/** "2026-11-19 09:40 PM" */
function printedAt(): string {
  return PRINTED_AT.format(new Date()).replace(",", "").toUpperCase();
}

/** "6h", "1.5h" or "3" — the middle column. */
function countLabel(line: Line): string {
  if (line.count == null) return "";
  return line.unit === "h" ? `${line.count}h` : String(line.count);
}

/** Every 30 minutes, "00:00" … "23:30". */
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => minutesToHHMM(i * 30));
const FROM_TIMES = Object.fromEntries(map(HALF_HOURS, (t) => [t, hhmmTo12Hour(t)]));
/** To ends at 11:59 PM — the whole last minute of the day counts. */
const TO_TIMES = { ...FROM_TIMES, "23:59": hhmmTo12Hour("23:59") };

/** A preset's whole days, 12:00 AM to 11:59 PM — the same presets as the
 *  Bookings date filter (2026-12-02). */
function presetReportRange(key: DateRangePresetKey): ReportRange {
  const { from, to } = presetRange(key, venueTodayISO());
  return { fromDate: from, fromTime: "00:00", toDate: to, toTime: "23:59" };
}

/** Today, 12:00 AM to 11:59 PM — what the page opens on and Reset goes back to. */
function todayRange(): ReportRange {
  return presetReportRange("today");
}

/** Which preset a range is, if any: its days and the whole of each day. */
function rangePreset(r: ReportRange): DateRangePresetKey | null {
  if (r.fromTime !== "00:00" || r.toTime !== "23:59") return null;
  return matchingPreset({ from: r.fromDate, to: r.toDate }, venueTodayISO());
}

/**
 * Reports › Daily Sales (2026-11-19): one branch, as an end-of-day receipt.
 * Print sends only the receipt, sized for an 80mm printer. 2026-12-02: From /
 * To date + time (was one day), any length, picked in a panel and applied
 * with Apply; opens on today, 12:00 AM to 11:59 PM.
 */
export function DailySalesReportClient({ branches }: { branches: Branch[] }) {
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  // Only an applied range lands here, and Apply needs a valid one.
  const [range, setRange] = useState<ReportRange>(todayRange);
  const [sharing, setSharing] = useState(false);

  const ready = Boolean(branchId);
  const { data, isLoading } = useSWR<Report>(
    ready ? `/api/admin/reports/daily-sales?${new URLSearchParams({ branchId, ...range })}` : null,
    fetcher,
    { onError: () => toast.error("Failed to load report.") },
  );

  /** Posts this report to the branch's Booking Update Telegram group. */
  async function shareToTelegram() {
    setSharing(true);
    try {
      const res = await fetch("/api/admin/reports/daily-sales/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branchId, ...range }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        toast.error(body?.error ?? "Couldn't share the report.");
        return;
      }
      toast.success("Report shared to the branch Telegram group.");
    } catch {
      toast.error("Couldn't share the report.");
    } finally {
      setSharing(false);
    }
  }

  return (
    <div>
      {/* Print only the receipt, sized for an 80mm roll. */}
      <style>{`
        @media print {
          @page { size: 80mm auto; margin: 3mm; }
          body * { visibility: hidden; }
          #daily-sales-receipt, #daily-sales-receipt * { visibility: visible; }
          #daily-sales-receipt {
            position: absolute; left: 0; top: 0; width: 74mm;
            margin: 0; padding: 0; border: none; box-shadow: none;
          }
        }
      `}</style>

      {/* Phone: branch and range full width, one per row, then the actions;
          sm+: one line, filters left, actions right (2026-12-02). */}
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center print:hidden">
        <Select
          value={branchId}
          onValueChange={(v) => v && setBranchId(v)}
          items={Object.fromEntries(map(branches, (b) => [b.id, b.name]))}
        >
          <SelectTrigger className="w-full sm:w-50">
            <SelectValue placeholder="Branch" />
          </SelectTrigger>
          <SelectContent>
            {map(branches, (b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <RangePicker value={range} onApply={setRange} />
        <div className="flex gap-2 sm:ml-auto">
          <Button
            size="sm"
            variant="outline"
            className="flex-auto sm:flex-none"
            disabled={!data}
            onClick={() => window.print()}
          >
            <Printer className="h-4 w-4" />
            Print
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="flex-auto sm:flex-none"
            disabled={!data || sharing}
            onClick={shareToTelegram}
          >
            <Send className="h-4 w-4" />
            {sharing ? "Sharing…" : "Share to Telegram"}
          </Button>
        </div>
      </div>

      {!ready ? (
        <p className="text-[13px] text-[#8A8598]">Pick a branch.</p>
      ) : isLoading || !data ? (
        <div className="mx-auto w-full max-w-100 space-y-2 rounded-xl border border-[#E4E1DA] bg-white p-5">
          {map([0, 1, 2, 3, 4, 5], (i) => (
            <Skeleton key={i} className="h-4 w-full" />
          ))}
        </div>
      ) : (
        <Receipt report={data} />
      )}
    </div>
  );
}

function Receipt({ report }: { report: Report }) {
  const s = report.summary;
  return (
    <div
      id="daily-sales-receipt"
      className="mx-auto w-full max-w-100 rounded-xl border border-[#E4E1DA] bg-white p-4 text-[13px] leading-snug text-black sm:p-5"
    >
      <div className="text-center text-[17px] font-bold">Grand Sports Center</div>
      <hr className="my-2 border-black" />
      <div>Printed At: {printedAt()}</div>
      <div>Branch: {report.branchName ?? "—"}</div>
      <div>Report From: {report.reportFrom}</div>
      <div>Report To: {report.reportTo}</div>
      <hr className="my-2 border-black" />

      {/* Same rows as receiptRows (lib/core/daily-sales.ts), 2026-11-21. */}
      <Heading>Sale Summary</Heading>
      <Row label="Number of Bookings" count="" amount={String(s.numberOfBookings)} />
      <Row
        label="Court Booking"
        count={s.courtBooking.hours ? `${s.courtBooking.hours}h` : ""}
        amount={formatCurrency(s.courtBooking.amount)}
      />
      <Items lines={report.courtItems} />
      <Row label="Add-ons" count="" amount={formatCurrency(s.addOns)} />
      <Items lines={report.addOnItems} />
      <Row label="Gross Sale" count="" amount={formatCurrency(s.grossSale)} />
      <Row
        label="Discount"
        count=""
        amount={s.discount > 0 ? `-${formatCurrency(s.discount)}` : formatCurrency(0)}
      />
      <Row label="Net Sale" count="" amount={formatCurrency(s.netSale)} />
      {/* After discount, court vs add-ons — saved on each booking (2026-11-27). */}
      <Row label="Court Booking" count="" amount={formatCurrency(s.netCourtBooking)} indent />
      <Row label="Add-ons" count="" amount={formatCurrency(s.netAddOns)} indent />
      <Row label="Ave Booking" count="" amount={formatCurrency(s.averageBooking)} />
      <Row
        label="Cancelled Bookings"
        count={String(s.cancelled.count)}
        amount={formatCurrency(s.cancelled.amount)}
      />
      <Row label="First Booking" count="" amount={s.firstBookingNo ?? "—"} />
      <Row label="Last Booking" count="" amount={s.lastBookingNo ?? "—"} />
      {/* Credit bought this day, all branches — not in Gross Sale (2026-11-26). */}
      <Row label="Top-up Credit" count={String(s.topUp.count)} amount={formatCurrency(s.topUp.amount)} />

      <Section title="Payment Method" lines={report.saleReport} />
      <Section title="Discount" lines={report.discountReport} hideCount money={minus} />
      <Section title="Source of Sale" lines={report.sourceReport} />
    </div>
  );
}

/** The button's short label (2026-12-02): a preset's name ("Last 7 days"),
 *  else "Dec 2 – Dec 8" for whole days, else with times ("Dec 2, 6:00 PM –
 *  Dec 3, 2:00 AM"; one day: "Dec 2, 6:00 PM – 11:00 PM"). The year shows only
 *  when it isn't this year. The receipt keeps the full stamps. */
function rangeLabel(r: ReportRange): string {
  const preset = rangePreset(r);
  if (preset) {
    // With its dates (2026-12-14): "Today - (14-12-2026)", "Last 7 days - (08-12-2026 – 14-12-2026)".
    const name = DATE_RANGE_PRESETS.find((p) => p.key === preset)?.label ?? "";
    const dmy = (iso: string) => format(parseISO(iso), "dd-MM-yyyy");
    const dates = r.fromDate === r.toDate ? dmy(r.fromDate) : `${dmy(r.fromDate)} – ${dmy(r.toDate)}`;
    return `${name} - (${dates})`;
  }
  const year = venueTodayISO().slice(0, 4);
  const pattern = r.fromDate.startsWith(year) && r.toDate.startsWith(year) ? "MMM d" : "MMM d, yyyy";
  const day = (iso: string) => format(parseISO(iso), pattern);
  const sameDay = r.fromDate === r.toDate;
  if (r.fromTime === "00:00" && r.toTime === "23:59") {
    return sameDay ? day(r.fromDate) : `${day(r.fromDate)} – ${day(r.toDate)}`;
  }
  const from = `${day(r.fromDate)}, ${hhmmTo12Hour(r.fromTime)}`;
  return sameDay
    ? `${from} – ${hhmmTo12Hour(r.toTime)}`
    : `${from} – ${day(r.toDate)}, ${hhmmTo12Hour(r.toTime)}`;
}

/**
 * One button showing the applied range (2026-12-02, after the user's reference
 * picker). It opens on the presets; a preset applies in one click. Custom…
 * shows From / To date + time beside them (under them on a phone), set with
 * Apply; Reset applies today. A range that isn't a preset opens on Custom.
 * On Custom a click outside doesn't close it — Cancel does (user's ask). Closing
 * without Apply drops the edits, and a range that can't be reported shows why
 * and keeps Apply off.
 */
function RangePicker({ value, onApply }: { value: ReportRange; onApply: (range: ReportRange) => void }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [draft, setDraft] = useState(value);
  const error = reportRangeError(draft);
  const setPart = (part: Partial<ReportRange>) => setDraft((d) => ({ ...d, ...part }));
  const applied = rangePreset(value);

  function openChange(next: boolean, details: PopoverRootChangeEventDetails) {
    // On Custom only Cancel / Apply / Reset (or Esc, the trigger) close it.
    if (!next && custom && (details.reason === "outside-press" || details.reason === "focus-out")) {
      details.cancel();
      return;
    }
    // Each opening starts from what is applied.
    if (next) {
      setDraft(value);
      setCustom(applied === null);
    }
    setOpen(next);
  }

  function apply(range: ReportRange) {
    onApply(range);
    setOpen(false);
  }

  const option = (on: boolean) =>
    cn(
      "cursor-pointer rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors",
      on ? "bg-[#1E3FBF] font-semibold text-white" : "text-[#16151F] hover:bg-[#F5F6F8]",
    );

  return (
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            // Wraps on a phone instead of running off the screen.
            className="h-auto min-h-8 w-full justify-start py-1 text-left font-normal whitespace-normal tabular-nums sm:w-auto sm:max-w-full"
          />
        }
      >
        <CalendarIcon className="h-4 w-4" />
        <span className="min-w-0 flex-1">{rangeLabel(value)}</span>
        <ChevronDownIcon className="h-4 w-4 text-muted-foreground" />
      </PopoverTrigger>
      {/* Custom on a phone: screen-wide, the pickers under the presets. */}
      <PopoverContent
        align="start"
        className={cn("w-auto flex-col gap-0 p-0 sm:flex-row", custom && "w-[calc(100vw-1rem)] sm:w-auto")}
      >
        <div
          className={cn(
            "flex min-w-[160px] flex-col gap-1 p-2 sm:w-[136px] sm:min-w-0",
            custom && "border-b border-[#E4E1DA] sm:border-r sm:border-b-0",
          )}
          aria-label="Presets"
          role="group"
        >
          {map(DATE_RANGE_PRESETS, (p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={!custom && applied === p.key}
              onClick={() => apply(presetReportRange(p.key))}
              className={option(!custom && applied === p.key)}
            >
              {p.label}
            </button>
          ))}
          <button type="button" aria-pressed={custom} onClick={() => setCustom(true)} className={option(custom)}>
            Custom…
          </button>
        </div>
        {custom ? (
          <div className="flex flex-col gap-3 p-3">
            {/* Time pickers commented out (2026-12-02, user's ask): Custom picks whole
                days, 12:00 AM → 11:59 PM. To bring them back, uncomment both
                TimeSelect lines and use grid-cols-[auto_minmax(0,1fr)_auto]. */}
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
              <span className="text-[13px] text-[#6B685F]">From</span>
              <DatePicker
                value={draft.fromDate}
                onChange={(v) => v && setPart({ fromDate: v })}
                className="w-full sm:w-[160px]"
              />
              {/* <TimeSelect value={draft.fromTime} items={FROM_TIMES} onChange={(v) => setPart({ fromTime: v })} /> */}
              <span className="text-[13px] text-[#6B685F]">To</span>
              <DatePicker
                value={draft.toDate}
                onChange={(v) => v && setPart({ toDate: v })}
                className="w-full sm:w-[160px]"
              />
              {/* <TimeSelect value={draft.toTime} items={TO_TIMES} onChange={(v) => setPart({ toTime: v })} /> */}
            </div>
            {error ? (
              <p className="text-[12.5px] text-[#C2410C]" aria-live="polite">
                {error}
              </p>
            ) : null}
            <div className="flex items-center justify-between border-t border-[#E4E1DA] pt-3">
              <Button type="button" size="sm" variant="ghost" onClick={() => apply(todayRange())}>
                Reset
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="button" size="sm" disabled={!!error} onClick={() => apply(draft)}>
                  Apply
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/** A time of day, every 30 minutes ("HH:MM" values, 12-hour labels). */
function TimeSelect({
  value,
  items,
  onChange,
}: {
  value: string;
  items: Record<string, string>;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)} items={items}>
      <SelectTrigger className="w-28">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {map(Object.entries(items), ([v, label]) => (
          <SelectItem key={v} value={v}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <div className="mt-3 mb-1 text-center text-[15px] font-bold">{children}</div>;
}

function Row({ label, count, amount, indent }: { label: string; count?: string; amount: string; indent?: boolean }) {
  return (
    <div className="flex gap-2">
      <span className={`min-w-0 flex-1${indent ? " pl-4" : ""}`}>{label}</span>
      {/* An empty count gives its width to the label (no wrap on a phone); the
          amount column stays right-aligned either way. */}
      {count ? <span className="w-12 shrink-0 text-right tabular-nums">{count}</span> : null}
      <span className="w-20 shrink-0 text-right tabular-nums">{amount}</span>
    </div>
  );
}

/** Money taken off: "-$14.00" ("$0.00" for none) — as discountLabel. */
function minus(n: number): string {
  return n > 0 ? `-${formatCurrency(n)}` : formatCurrency(0);
}

/** The lines under Court Booking / Add-ons, indented (was the Item Report). */
function Items({ lines }: { lines: Line[] }) {
  return (
    <>
      {map(lines, (l, i) => (
        <Row key={`${l.label}-${i}`} label={l.label} count={countLabel(l)} amount={formatCurrency(l.amount)} indent />
      ))}
    </>
  );
}

// `money` formats each amount and the total (Discount prints "-$14.00").
function Section({
  title,
  lines,
  hideCount,
  money = formatCurrency,
}: {
  title: string;
  lines: Line[];
  hideCount?: boolean;
  money?: (n: number) => string;
}) {
  return (
    <>
      <Heading>{title}</Heading>
      {lines.length === 0 ? (
        <div className="text-center text-[#6B685F]">None</div>
      ) : (
        <>
          {map(lines, (l, i) => (
            <Row
              key={`${l.label}-${i}`}
              label={l.label}
              count={hideCount ? undefined : countLabel(l)}
              amount={money(l.amount)}
            />
          ))}
          <div className="ml-auto mt-0.5 w-[60%] border-t border-black" />
          <Row label="Total" count={hideCount ? undefined : ""} amount={money(sumBy(lines, "amount"))} />
        </>
      )}
    </>
  );
}
