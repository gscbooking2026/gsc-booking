"use client";

import { useState } from "react";
import { map, sumBy } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Printer, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fetcher } from "@/lib/fetcher";
import { formatCurrency } from "@/lib/format";
import { venueTodayISO } from "@/lib/time";

type Branch = { id: string; name: string };
type Line = { label: string; count?: number; unit?: "h"; amount: number };
type Report = {
  branchName: string | null;
  date: string;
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

/**
 * Reports › Daily Sales (2026-11-19): one branch, one day, as an end-of-day
 * receipt. Print sends only the receipt, sized for an 80mm printer.
 */
export function DailySalesReportClient({ branches }: { branches: Branch[] }) {
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [date, setDate] = useState(venueTodayISO());
  const [sharing, setSharing] = useState(false);

  const ready = Boolean(branchId && date);
  const { data, isLoading } = useSWR<Report>(
    ready ? `/api/admin/reports/daily-sales?${new URLSearchParams({ branchId, date })}` : null,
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
        body: JSON.stringify({ branchId, date }),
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

      <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden">
        <Select
          value={branchId}
          onValueChange={(v) => v && setBranchId(v)}
          items={Object.fromEntries(map(branches, (b) => [b.id, b.name]))}
        >
          <SelectTrigger className="w-50">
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
        <DatePicker value={date} onChange={(v) => v && setDate(v)} />
        <Button size="sm" variant="outline" disabled={!data} onClick={() => window.print()}>
          <Printer className="h-4 w-4" />
          Print
        </Button>
        <Button size="sm" variant="outline" disabled={!data || sharing} onClick={shareToTelegram}>
          <Send className="h-4 w-4" />
          {sharing ? "Sharing…" : "Share to Telegram"}
        </Button>
      </div>

      {!ready ? (
        <p className="text-[13px] text-[#8A8598]">Pick a branch and a date.</p>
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
      className="mx-auto w-full max-w-100 rounded-xl border border-[#E4E1DA] bg-white p-5 text-[13px] leading-snug text-black"
    >
      <div className="text-center text-[17px] font-bold">Grand Sports Center</div>
      <hr className="my-2 border-black" />
      <div>Printed At: {printedAt()}</div>
      <div>Branch: {report.branchName ?? "—"}</div>
      <div>Report From: {report.date} 12:00 AM</div>
      <div>Report To: {report.date} 11:59 PM</div>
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

function Heading({ children }: { children: React.ReactNode }) {
  return <div className="mt-3 mb-1 text-center text-[15px] font-bold">{children}</div>;
}

function Row({ label, count, amount, indent }: { label: string; count?: string; amount: string; indent?: boolean }) {
  return (
    <div className="flex gap-2">
      <span className={`min-w-0 flex-1${indent ? " pl-4" : ""}`}>{label}</span>
      {count != null ? <span className="w-12 shrink-0 text-right tabular-nums">{count}</span> : null}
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
