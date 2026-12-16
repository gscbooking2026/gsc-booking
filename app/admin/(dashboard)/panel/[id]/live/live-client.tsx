"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { map } from "lodash-es";
import useSWR from "swr";
import { ChevronLeft, Maximize2, Minimize2, Pencil, RefreshCw } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { fetcher } from "@/lib/fetcher";
import { formatCurrency, formatEnum } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BrandLoader } from "../../../_components/brand-loader";
import { RefreshBar } from "../../../_components/refresh-bar";
import { STATUS_STYLES } from "../../../_components/booking-status-badge";
import { isPastHour, localDateString } from "../../../live-courts/shared";
import {
  BOARD,
  type Cell,
  type Fit,
  FONT_PX,
  type Segment,
  type Tier,
  bookingBlockMode,
  courtHeaderMode,
  fitBoard,
  hourWindow,
  nowMark,
  segmentsOf,
  shortCourtLabel,
} from "./board";

/** Same poll as the Live Courts board, so the two screens agree within 30s. */
const REFRESH_INTERVAL_MS = 30_000;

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
    /** Court columns shown at once. */
    columns: number;
    branch: { id: string; name: string };
    courts: { id: string }[];
  };
  courts: ScreenCourt[];
};

/** "Tue, Oct 27, 09:42:15" — seconds, so a 30s poll visibly moves it. */
function refreshedLabel(at: Date) {
  const day = at.toLocaleDateString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  return `${day}, ${time}`;
}

/** Whether the page is in full screen, kept in step with Esc and the browser's own
 *  exit as well as the button. */
function useFullscreen() {
  const active = useSyncExternalStore(
    (onChange) => {
      document.addEventListener("fullscreenchange", onChange);
      return () => document.removeEventListener("fullscreenchange", onChange);
    },
    () => !!document.fullscreenElement,
    () => false,
  );
  // iPhone Safari has no element full screen, so the button hides there.
  const supported = useSyncExternalStore(
    () => () => {},
    () => document.fullscreenEnabled,
    () => false,
  );
  return { active, supported };
}

const hh = (hour: number) => `${String(hour % 24).padStart(2, "0")}:00`;

/**
 * One panel on one screen — a venue TV, courts across and hours down. Fits itself
 * to the viewport and never scrolls, with every court and hour on screen at once.
 * A line marks the current time. The board is display-only — nothing on it is
 * clickable. Full screen hides the admin chrome, for a TV.
 */
export function PanelLive({ id, canEdit }: { id: string; canEdit: boolean }) {
  // The clock moves with the poll, not on its own timer: the time line, the
  // greyed-out past slots and "passed" all step together with the board's data.
  const [now, setNow] = useState(() => new Date());
  // Always today: the board rolls over to the next day with the first poll after
  // midnight.
  const date = localDateString(now);
  // Only a poll that got data counts as a refresh — a failed one keeps the board
  // (and this time) from the last good one.
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null);
  const { data, error, isValidating, mutate } = useSWR<Screen>(
    `/api/admin/panels/${id}/screen?date=${date}`,
    fetcher,
    {
      refreshInterval: REFRESH_INTERVAL_MS,
      keepPreviousData: true,
      onSuccess: () => {
        const at = new Date();
        setNow(at);
        setRefreshedAt(at);
      },
      onError: () => setNow(new Date()),
    },
  );
  // As on Live Courts: a poll refreshing the board in place shows the hairline
  // bar, not the loader — the first load has no board to keep on screen.
  const refreshing = isValidating && !!data;

  // The board element only exists once there are courts to draw — re-attach then.
  const boardShown = (data?.courts.length ?? 0) > 0;
  const boardRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const fullscreen = useFullscreen();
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
  const columns = data?.panel.columns ?? 4;
  const fit = useMemo(
    () =>
      fitBoard({
        columns,
        courts: courts.length,
        hours: dayHours.hours,
        ...size,
      }),
    [columns, courts.length, dayHours.hours, size],
  );
  const segments = useMemo(
    () =>
      map(courts, (c) =>
        segmentsOf(c.hours, dayHours.firstHour, c.status === "maintenance"),
      ),
    [courts, dayHours.firstHour],
  );

  function toggleFullscreen() {
    const request = document.fullscreenElement
      ? document.exitFullscreen()
      : rootRef.current?.requestFullscreen();
    request?.catch(() => {});
  }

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
    <div
      ref={rootRef}
      className={cn(
        "flex h-full flex-col gap-2 py-3",
        // Out of the dashboard shell, so it brings the shell's background and gutter.
        fullscreen.active && "bg-[#F5F6F8] px-4 lg:px-8",
      )}
    >
      <RefreshBar active={refreshing} />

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
            {data?.panel.branch.name ?? "…"}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <span className="mr-1.5 text-[12px] text-[#6B685F] tabular-nums">
            Last refreshed {refreshedAt ? refreshedLabel(refreshedAt) : "…"}
          </span>
          <Button
            variant="outline"
            size="icon"
            aria-label="Refresh"
            onClick={() => mutate()}
            disabled={refreshing}
          >
            <RefreshCw
              className={cn("h-4 w-4", refreshing && "animate-spin")}
            />
          </Button>
          {fullscreen.supported ? (
            <Button variant="outline" onClick={toggleFullscreen}>
              {fullscreen.active ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
              {fullscreen.active ? "Exit full screen" : "Full screen"}
            </Button>
          ) : null}
        </div>
      </header>

      <Legend />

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
            {size.width > 0 ? (
              <Board
                courts={courts}
                segments={segments}
                firstHour={dayHours.firstHour}
                hourCount={dayHours.hours}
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
 * The grid itself: a time gutter, then `fit.tracks` court columns (empty on the
 * right when the panel has fewer courts than its column count) and one row per
 * half hour. Tracks are `minmax(0, 1fr)`, so the grid always fills its box and
 * never overflows; the fit only decides text size.
 */
function Board({
  courts,
  segments,
  firstHour,
  hourCount,
  fit,
  date,
  now,
}: {
  courts: ScreenCourt[];
  segments: Segment[][];
  firstHour: number;
  hourCount: number;
  fit: Fit;
  date: string;
  now: Date;
}) {
  const halves = hourCount * 2;
  const fontPx = FONT_PX[fit.tier];
  const halfPx = fit.hourPx / 2;
  const hours = Array.from({ length: hourCount }, (_, i) => firstHour + i);
  const mark = nowMark({
    date,
    today: localDateString(now),
    nowMinutes: now.getHours() * 60 + now.getMinutes(),
    firstHour,
    hours: hourCount,
  });

  return (
    <div
      className="grid h-full w-full"
      style={{
        gap: BOARD.GAP,
        fontSize: fontPx,
        gridTemplateColumns: `${fit.labelCol}px repeat(${fit.tracks}, minmax(0, 1fr))`,
        gridTemplateRows: `${BOARD.HEAD}px repeat(${halves}, minmax(0, 1fr))`,
      }}
    >
      {/* Court labels */}
      {map(courts, (court, i) => (
        <CourtLabel
          key={court.id}
          court={court}
          widthPx={fit.courtPx}
          style={{ gridColumn: `${i + 2}`, gridRow: "1" }}
        />
      ))}

      {/* Hour labels */}
      {map(hours, (hour, i) => (
        <div
          key={hour}
          className="flex items-start pt-0.5 text-[11px] font-medium text-[#52525B] tabular-nums"
          style={{ gridColumn: "1", gridRow: `${i * 2 + 2} / span 2` }}
        >
          {hh(hour)}
        </div>
      ))}
      {/* Cells */}
      {map(courts, (court, ci) =>
        map(segments[ci], (seg) => {
          const past = isPastHour(date, seg.hour, now, seg.minutes);
          return (
            <SegmentCell
              key={`${court.id}-${seg.start}`}
              seg={seg}
              court={court}
              past={past}
              tier={fit.tier}
              widthPx={fit.courtPx}
              heightPx={seg.span * halfPx}
              style={{
                gridColumn: `${ci + 2}`,
                gridRow: `${seg.start + 2} / span ${seg.span}`,
              }}
            />
          );
        }),
      )}
      {/* Current time: a line across every court, with the time in the gutter. It
          sits inside the half-hour row it falls in, so it lines up with the cells
          however the gaps fall. It stops at the
          last court rather than crossing the empty columns. */}
      {mark ? (
        <>
          <div
            aria-hidden
            className="pointer-events-none relative z-10"
            style={{
              gridColumn: `2 / span ${courts.length}`,
              gridRow: `${mark.half + 2}`,
            }}
          >
            <div
              className="absolute inset-x-0 h-0.5 -translate-y-1/2 bg-[#E5484D] shadow-[0_0_0_1px_rgba(255,255,255,0.7)]"
              style={{ top: `${mark.fraction * 100}%` }}
            />
          </div>
          <div
            className="pointer-events-none relative z-10"
            style={{ gridColumn: "1", gridRow: `${mark.half + 2}` }}
          >
            <span
              className="absolute right-0 -translate-y-1/2 rounded-full bg-[#E5484D] px-1.5 text-[10px] leading-[16px] font-bold text-white tabular-nums"
              style={{ top: `${mark.fraction * 100}%` }}
            >
              {`${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`}
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}

function CourtLabel({
  court,
  widthPx,
  style,
}: {
  court: ScreenCourt;
  widthPx: number;
  style: React.CSSProperties;
}) {
  const mode = courtHeaderMode(widthPx);
  return (
    <div
      className="flex min-w-0 items-center gap-1.5 overflow-hidden px-1"
      style={style}
      title={court.code}
    >
      <span className="truncate text-[12px] font-bold uppercase">
        {mode === "short" ? shortCourtLabel(court.code) : court.code}
      </span>
      {mode === "full" && court.sport ? (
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
  tier,
  widthPx,
  heightPx,
  style,
}: {
  seg: Segment;
  court: ScreenCourt;
  past: boolean;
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
      ? `${court.code} · ${seg.booking.no ?? "—"} · ${seg.booking.customerName}${seg.booking.phone ? ` · ${seg.booking.phone}` : ""} · ${range} · ${formatCurrency(seg.booking.total)} · ${formatEnum(seg.booking.status)}`
      : seg.kind === "blocked"
        ? `${court.code} · ${range} · Maintenance${seg.block?.reason ? ` — ${seg.block.reason}` : ""}`
        : `${court.code} · ${range} · ${seg.rate == null ? "Open" : formatCurrency(seg.rate)}`;

  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 overflow-hidden rounded-[5px] border text-left leading-[1.3]",
        STATE_CLASS[state],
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

/** The booking's payment status as a small pill, in the same colours the status
 *  badge uses everywhere else in the admin. */
function StatusPill({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-1.5 text-[0.85em] leading-[1.45] font-bold uppercase",
        STATUS_STYLES[status] ?? "bg-white/70 text-[#3F3F46]",
      )}
    >
      {formatEnum(status)}
    </span>
  );
}

/** Booking no. (regular, never cut) + total (bold) → customer (bold, cut first)
 *  with the masked phone beside it + payment status. */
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
          <span className="shrink-0">{booking.no ?? "—"}</span>
          <span className="shrink-0 font-bold">{total}</span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate font-bold">{booking.customerName}</span>
          {booking.phone ? (
            <span className="shrink-0 tabular-nums opacity-80">· {booking.phone}</span>
          ) : null}
          <span className="ml-auto flex shrink-0">
            <StatusPill status={booking.status} />
          </span>
        </div>
      </div>
    );
  }
  if (mode === "one-line") {
    return (
      <div className="flex w-full min-w-0 items-center gap-1.5 px-2">
        <span className="shrink-0">{booking.no ?? "—"}</span>
        <span className="min-w-0 truncate font-bold">
          · {booking.customerName}
        </span>
        {booking.phone ? (
          <span className="shrink-0 tabular-nums opacity-80">· {booking.phone}</span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <StatusPill status={booking.status} />
          <span className="font-bold">{total}</span>
        </span>
      </div>
    );
  }
  // Narrow: one fact per line, keeping as many as fit — the number always first.
  const rest = [
    <span key="name" className="truncate font-bold">{booking.customerName}</span>,
    ...(booking.phone
      ? [<span key="phone" className="truncate tabular-nums opacity-80">{booking.phone}</span>]
      : []),
    <span key="status" className="flex"><StatusPill status={booking.status} /></span>,
    <span key="total" className="truncate font-bold">{total}</span>,
  ];
  return (
    <div className="flex w-full min-w-0 flex-col justify-center px-1">
      <span className="shrink-0 whitespace-nowrap">{booking.no ?? "—"}</span>
      {rest.slice(0, lines - 1)}
    </div>
  );
}
