"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { map, slice } from "lodash-es";
import useSWR from "swr";
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Pencil,
  Play,
  RefreshCw,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fetcher } from "@/lib/fetcher";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BrandLoader } from "../../../_components/brand-loader";
import {
  isCurrentHour,
  isPastHour,
  localDateString,
  useNow,
} from "../../../live-courts/shared";
import type { PanelLayout } from "../../shared";
import {
  BOARD,
  type Cell,
  type Fit,
  FONT_PX,
  type Page,
  type Segment,
  type Tier,
  bookingBlockMode,
  clipToPage,
  courtHeaderMode,
  fitBoard,
  hourWindow,
  pagesOf,
  segmentsOf,
  shortCourtLabel,
} from "./board";

/** Same poll as the Live Courts board, so the two screens agree within 30s. */
const REFRESH_INTERVAL_MS = 30_000;
/** How long each page stays up when the board doesn't fit on one (SPEC §5.4). */
const PAGE_SECONDS = 15;

type ScreenCourt = {
  id: string;
  code: string;
  status: string;
  sport: { id: string; name: string } | null;
  hours: Cell[];
};

type Screen = {
  panel: {
    id: string;
    name: string;
    layout: PanelLayout;
    branch: { id: string; name: string };
    courts: { id: string }[];
  };
  panels: { id: string; name: string }[];
  courts: ScreenCourt[];
};

function shiftDate(dateStr: string, days: number) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dateLabel(dateStr: string) {
  return new Date(`${dateStr}T00:00:00.000Z`).toLocaleDateString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

const hh = (hour: number) => `${String(hour % 24).padStart(2, "0")}:00`;

/**
 * One panel on one screen, read-only (PLAN §1) — a venue TV. Fits itself to the
 * viewport and never scrolls: when cells would get too small to read, it splits
 * into pages that rotate every 15s instead.
 */
export function PanelLive({ id, canEdit }: { id: string; canEdit: boolean }) {
  const router = useRouter();
  const now = useNow();
  const [date, setDate] = useState(() => localDateString());
  const { data, error, isValidating, mutate } = useSWR<Screen>(
    `/api/admin/panels/${id}/screen?date=${date}`,
    fetcher,
    { refreshInterval: REFRESH_INTERVAL_MS, keepPreviousData: true },
  );

  // The board element only exists once there are courts to draw — re-attach then.
  const boardShown = (data?.courts.length ?? 0) > 0;
  const boardRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((s) =>
        s.width === width && s.height === height ? s : { width, height },
      );
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [boardShown]);

  const courts = useMemo(() => data?.courts ?? [], [data]);
  const dayHours = useMemo(() => hourWindow(courts), [courts]);
  const layout = data?.panel.layout ?? "columns";
  const fit = useMemo(
    () =>
      fitBoard({
        layout,
        courts: courts.length,
        hours: dayHours.hours,
        ...size,
      }),
    [layout, courts.length, dayHours.hours, size],
  );
  const pages = useMemo(
    () => pagesOf(courts.length, dayHours.hours, fit),
    [courts.length, dayHours.hours, fit],
  );
  const segments = useMemo(
    () =>
      map(courts, (c) =>
        segmentsOf(c.hours, dayHours.firstHour, c.status === "maintenance"),
      ),
    [courts, dayHours.firstHour],
  );

  const [pageIndex, setPageIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(PAGE_SECONDS);
  const paging = pages.length > 1;
  const page = pages[pageIndex % pages.length];

  useEffect(() => {
    if (!paging || paused) return;
    const tick = setInterval(() => {
      setSecondsLeft((s) => {
        if (s > 1) return s - 1;
        setPageIndex((i) => (i + 1) % pages.length);
        return PAGE_SECONDS;
      });
    }, 1000);
    return () => clearInterval(tick);
  }, [paging, paused, pages.length]);

  const turnPage = (step: number) => {
    setPageIndex((i) => (i + step + pages.length) % pages.length);
    setSecondsLeft(PAGE_SECONDS);
  };

  // Each booking once, however many cells or pages it spans.
  const summary = useMemo(() => {
    const bookings = new Map<string, { last: Segment; total: number }>();
    for (const seg of segments.flat()) {
      if (!seg.booking) continue;
      bookings.set(seg.booking.id, {
        last: seg,
        total: Number(seg.booking.total ?? 0),
      });
    }
    let passed = 0;
    for (const { last } of bookings.values())
      if (isPastHour(date, last.hour, now, last.minutes)) passed++;
    return { count: bookings.size, passed, remaining: bookings.size - passed };
  }, [segments, date, now]);

  if (error && !data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-[14px] text-[#6B685F]">
        <p>This panel doesn&rsquo;t exist or was deleted.</p>
        {canEdit ? (
          <Link
            href="/admin/panel"
            className={buttonVariants({ variant: "outline" })}
          >
            <ChevronLeft className="h-4 w-4" />
            Panels
          </Link>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-2 py-3">
      {/* Header — one compact strip that wraps on a phone. */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h1
            className="truncate text-[22px] leading-tight uppercase"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {data?.panel.name ?? "Live Courts"}
          </h1>
          <p className="text-[12px] text-[#6B685F]">
            {dateLabel(date)} · {data?.panel.branch.name ?? "…"} ·
            auto-refreshes every 30s
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          <Chip value={summary.count} label="bookings" />
          <Chip value={summary.passed} label="passed" />
          <Chip value={summary.remaining} label="remaining" />
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {data && data.panels.length > 1 ? (
            <Select
              value={id}
              onValueChange={(v) =>
                v && v !== id && router.push(`/admin/panel/${v}/live`)
              }
              items={Object.fromEntries(
                map(data.panels, (p) => [p.id, p.name]),
              )}
            >
              <SelectTrigger className="w-44" aria-label="Panel">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {map(data.panels, (p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous day"
            onClick={() => setDate((d) => shiftDate(d, -1))}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          {date !== localDateString(now) ? (
            <Button
              variant="outline"
              onClick={() => setDate(localDateString())}
            >
              Today
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="icon"
            aria-label="Next day"
            onClick={() => setDate((d) => shiftDate(d, 1))}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Refresh"
            onClick={() => mutate()}
          >
            <RefreshCw
              className={cn("h-4 w-4", isValidating && "animate-spin")}
            />
          </Button>
          {canEdit ? (
            <Link
              href={`/admin/panel/${id}`}
              className={buttonVariants({ variant: "outline" })}
            >
              <Pencil className="h-4 w-4" />
              Edit panel
            </Link>
          ) : null}
        </div>
      </header>

      <Legend />

      {/* Takes space only when it's needed — the board re-measures around it. */}
      {paging && page ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-[#C7D0F5] bg-[#EEF2FF] px-3 py-1.5 text-[12px] text-[#3730A3]"
        >
          <span>
            Screen too small for everything · page{" "}
            {(pageIndex % pages.length) + 1} of {pages.length} ·{" "}
            {pageLabel(page, courts, dayHours.firstHour)} ·{" "}
            {paused ? "paused" : `next in ${secondsLeft}s`}
          </span>
          <div className="ml-auto flex gap-1">
            <Button
              size="icon-sm"
              variant="outline"
              aria-label="Previous page"
              onClick={() => turnPage(-1)}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={paused ? "Resume" : "Pause"}
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? (
                <Play className="h-3.5 w-3.5" />
              ) : (
                <Pause className="h-3.5 w-3.5" />
              )}
            </Button>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label="Next page"
              onClick={() => turnPage(1)}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      ) : null}

      {/* Panel card. min-h-0 lets the grid inside shrink to the space left. */}
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#E4E1DA] bg-white p-2">
        {!data ? (
          <div className="m-auto">
            <BrandLoader />
          </div>
        ) : courts.length === 0 ? (
          <div className="m-auto text-center text-[13px] text-[#6B685F]">
            <p>No courts on this panel yet.</p>
            {canEdit ? (
              <Link
                href={`/admin/panel/${id}`}
                className={cn(buttonVariants({ variant: "outline" }), "mt-3")}
              >
                <Pencil className="h-4 w-4" />
                Add courts
              </Link>
            ) : null}
          </div>
        ) : (
          <div ref={boardRef} className="min-h-0 flex-1 overflow-hidden">
            {size.width > 0 && page ? (
              <Board
                layout={layout}
                courts={slice(courts, page.courtStart, page.courtEnd)}
                segments={slice(segments, page.courtStart, page.courtEnd)}
                page={page}
                firstHour={dayHours.firstHour}
                fit={fit}
                date={date}
                now={now}
              />
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}

function pageLabel(page: Page, courts: ScreenCourt[], firstHour: number) {
  const parts: string[] = [];
  if (page.courtEnd - page.courtStart < courts.length) {
    parts.push(
      `${courts[page.courtStart]?.code} – ${courts[page.courtEnd - 1]?.code}`,
    );
  }
  parts.push(
    `${hh(firstHour + page.hourStart)}–${hh(firstHour + page.hourEnd)}`,
  );
  return parts.join(" · ");
}

function Chip({ value, label }: { value: number; label: string }) {
  return (
    <span className="rounded-full border border-[#E4E1DA] bg-white px-2.5 py-0.5">
      <span className="font-bold tabular-nums">{value}</span>{" "}
      <span className="text-[#6B685F]">{label}</span>
    </span>
  );
}

const STATE_CLASS = {
  open: "border-[#9CCFA9] bg-[#E7F3EA] text-[#2F6B3F]",
  past: "border-[#E4E4E7] bg-[#F4F4F5] text-[#A1A1AA]",
  booked: "border-[#F2B8B8] bg-[#FCE8E8] text-[#7F1D1D]",
  played:
    "border-[#E4E4E7] bg-[repeating-linear-gradient(135deg,#F4F4F5_0_6px,#E9E9EC_6px_12px)] text-[#3F3F46]",
  blocked: "border-[#F3C27A] bg-[#FDEFD9] text-[#9A5B0B]",
} as const;

function Legend() {
  const items = [
    ["Open", STATE_CLASS.open],
    ["Booked", STATE_CLASS.booked],
    ["Maintenance", STATE_CLASS.blocked],
    ["Hour passed", STATE_CLASS.past],
    ["Passed · booked", STATE_CLASS.played],
  ] as const;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#6B685F] max-sm:hidden">
      {map(items, ([label, cls]) => (
        <span key={label} className="inline-flex items-center gap-1">
          <span className={cn("h-2.5 w-2.5 rounded-sm border", cls)} />
          {label}
        </span>
      ))}
    </div>
  );
}

/**
 * The grid itself. `columns`: a time gutter, then one column per court and one row
 * per half hour. `rows`: a court-name column, then one row per court and one column
 * per half hour. Tracks are `minmax(0, 1fr)`, so the grid always fills its box and
 * never overflows; the fit only decides text size and paging.
 */
function Board({
  layout,
  courts,
  segments,
  page,
  firstHour,
  fit,
  date,
  now,
}: {
  layout: PanelLayout;
  courts: ScreenCourt[];
  segments: Segment[][];
  page: Page;
  firstHour: number;
  fit: Fit;
  date: string;
  now: Date;
}) {
  const halves = (page.hourEnd - page.hourStart) * 2;
  const columns = layout === "columns";
  const fontPx = FONT_PX[fit.tier];
  const halfPx = fit.hourPx / 2;
  const hours = Array.from(
    { length: page.hourEnd - page.hourStart },
    (_, i) => firstHour + page.hourStart + i,
  );

  // Grid position helpers: `axis` = the court's index, `t` = half-hour offset.
  const place = (court: number, start: number, span: number) =>
    columns
      ? { gridColumn: `${court + 2}`, gridRow: `${start + 2} / span ${span}` }
      : { gridRow: `${court + 2}`, gridColumn: `${start + 2} / span ${span}` };

  return (
    <div
      className="grid h-full w-full"
      style={{
        gap: BOARD.GAP,
        fontSize: fontPx,
        gridTemplateColumns: columns
          ? `${fit.labelCol}px repeat(${courts.length}, minmax(0, 1fr))`
          : `${fit.labelCol}px repeat(${halves}, minmax(0, 1fr))`,
        gridTemplateRows: columns
          ? `${BOARD.HEAD}px repeat(${halves}, minmax(0, 1fr))`
          : `${BOARD.HEAD}px repeat(${courts.length}, minmax(0, 1fr))`,
      }}
    >
      {/* Court labels */}
      {map(courts, (court, i) => (
        <CourtLabel
          key={court.id}
          court={court}
          widthPx={columns ? fit.courtPx : fit.labelCol}
          style={
            columns
              ? { gridColumn: `${i + 2}`, gridRow: "1" }
              : { gridColumn: "1", gridRow: `${i + 2}` }
          }
          vertical={!columns}
        />
      ))}

      {/* Hour labels, with NOW on the current one */}
      {map(hours, (hour, i) => {
        const label = hh(hour);
        const current = isCurrentHour(date, label, now);
        return (
          <div
            key={hour}
            className={cn(
              "flex items-center gap-1 text-[11px] font-medium text-[#52525B] tabular-nums",
              columns ? "justify-start" : "justify-start px-1",
            )}
            style={
              columns
                ? { gridColumn: "1", gridRow: `${i * 2 + 2} / span 2` }
                : { gridRow: "1", gridColumn: `${i * 2 + 2} / span 2` }
            }
          >
            {current ? (
              <span className="rounded-full bg-[#4F46E5] px-1.5 text-[9px] font-bold text-white">
                NOW
              </span>
            ) : (
              label
            )}
          </div>
        );
      })}

      {/* Cells */}
      {map(courts, (court, ci) =>
        map(segments[ci], (seg) => {
          const clipped = clipToPage(seg, page);
          if (!clipped) return null;
          const past = isPastHour(date, seg.hour, now, seg.minutes);
          const current = isCurrentHour(date, seg.hour, now, seg.minutes);
          const widthPx = columns ? fit.courtPx : clipped.span * halfPx;
          const heightPx = columns ? clipped.span * halfPx : fit.courtPx;
          return (
            <SegmentCell
              key={`${court.id}-${seg.start}`}
              seg={seg}
              court={court}
              past={past}
              current={current}
              tier={fit.tier}
              widthPx={widthPx}
              heightPx={heightPx}
              style={place(ci, clipped.start, clipped.span)}
            />
          );
        }),
      )}
    </div>
  );
}

function CourtLabel({
  court,
  widthPx,
  style,
  vertical,
}: {
  court: ScreenCourt;
  widthPx: number;
  style: React.CSSProperties;
  vertical: boolean;
}) {
  const mode = courtHeaderMode(widthPx);
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-1.5 overflow-hidden",
        vertical ? "pr-2" : "px-1",
      )}
      style={style}
      title={court.code}
    >
      <span className="truncate text-[12px] font-bold uppercase">
        {mode === "short" ? shortCourtLabel(court.code) : court.code}
      </span>
      {mode === "full" && court.sport && !vertical ? (
        <span className="shrink-0 rounded-full bg-[#EEEAFE] px-1.5 text-[10px] font-medium text-[#5B3FD6] uppercase">
          {court.sport.name}
        </span>
      ) : null}
    </div>
  );
}

function SegmentCell({
  seg,
  court,
  past,
  current,
  tier,
  widthPx,
  heightPx,
  style,
}: {
  seg: Segment;
  court: ScreenCourt;
  past: boolean;
  current: boolean;
  tier: Tier;
  widthPx: number;
  heightPx: number;
  style: React.CSSProperties;
}) {
  const state =
    seg.kind === "booked"
      ? past
        ? "played"
        : "booked"
      : past
        ? "past"
        : seg.kind;
  const range = `${seg.hour}, ${seg.minutes} min`;
  const title =
    seg.kind === "booked" && seg.booking
      ? `${court.code} · ${seg.booking.no} · ${seg.booking.customerName} · ${range} · ${formatCurrency(seg.booking.total)}${seg.booking.status === "pending" ? " · pending payment" : ""}`
      : seg.kind === "blocked"
        ? `${court.code} · ${range} · Maintenance${seg.block?.reason ? ` — ${seg.block.reason}` : ""}`
        : `${court.code} · ${range} · ${seg.rate == null ? "Open" : formatCurrency(seg.rate)}`;

  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 overflow-hidden rounded-[5px] border leading-[1.3]",
        STATE_CLASS[state],
        current && "ring-2 ring-[#4F46E5]/50 ring-inset",
      )}
      style={style}
      title={title}
      aria-label={title}
    >
      {seg.kind === "booked" && seg.booking ? (
        <BookingBlock
          booking={seg.booking}
          tier={tier}
          widthPx={widthPx}
          heightPx={heightPx}
        />
      ) : (
        <span className="m-auto truncate px-1 opacity-90">
          {seg.kind === "blocked"
            ? widthPx >= 90
              ? "Maintenance"
              : "Maint."
            : seg.rate == null
              ? ""
              : formatPrice(seg.rate, tier)}
        </span>
      )}
    </div>
  );
}

/** "$12.00" when there's room, "$12" in the smaller tiers. */
function formatPrice(value: number, tier: Tier) {
  return tier === "full"
    ? formatCurrency(value)
    : `$${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

/** Booking no. (regular, never cut) → customer (bold, cut first) → total (bold). */
function BookingBlock({
  booking,
  tier,
  widthPx,
  heightPx,
}: {
  booking: NonNullable<Segment["booking"]>;
  tier: Tier;
  widthPx: number;
  heightPx: number;
}) {
  const { mode, lines } = bookingBlockMode(widthPx, heightPx, tier);
  const total =
    booking.total == null ? "" : formatPrice(Number(booking.total), tier);

  if (mode === "two-line") {
    return (
      <div className="flex w-full min-w-0 flex-col justify-center px-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="shrink-0">{booking.no}</span>
          <span className="shrink-0 font-bold">{total}</span>
        </div>
        <span className="truncate font-bold">{booking.customerName}</span>
      </div>
    );
  }
  if (mode === "one-line") {
    return (
      <div className="flex w-full min-w-0 items-center gap-1.5 px-2">
        <span className="shrink-0">{booking.no}</span>
        <span className="min-w-0 truncate font-bold">
          · {booking.customerName}
        </span>
        <span className="ml-auto shrink-0 font-bold">{total}</span>
      </div>
    );
  }
  // Narrow: one fact per line, keeping as many as fit — the number always first.
  return (
    <div className="flex w-full min-w-0 flex-col justify-center px-1">
      <span className="shrink-0 whitespace-nowrap">{booking.no}</span>
      {lines >= 2 ? (
        <span className="truncate font-bold">{booking.customerName}</span>
      ) : null}
      {lines >= 3 ? <span className="truncate font-bold">{total}</span> : null}
    </div>
  );
}
