"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { includes, map, some, sortBy, without } from "lodash-es";
import useSWR from "swr";
import { ChevronLeft, ChevronRight, Pencil, RefreshCw } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fetcher } from "@/lib/fetcher";
import { formatCurrency, formatEnum } from "@/lib/format";
import { halfHoursFromStart } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BrandLoader } from "../../../_components/brand-loader";
import { WalkInDrawer } from "../../../_components/walkin-drawer";
import { STATUS_STYLES } from "../../../_components/booking-status-badge";
import {
  isPastHour,
  localDateString,
  useNow,
} from "../../../live-courts/shared";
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
import { BlockSlotDialog, SelectionBar, type SlotSelection, releaseBlocks } from "./slot-actions";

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
    layout: number;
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
 * One panel on one screen — a venue TV, courts across and hours down. Fits itself
 * to the viewport and never scrolls, with every court and hour on screen at once.
 * A line marks the current time. As on Live Courts, clicking an open slot picks it
 * and a bar offers Book (the walk-in drawer) or Block (maintenance); clicking a
 * booking opens that booking.
 */
export function PanelLive({ id, canEdit }: { id: string; canEdit: boolean }) {
  const router = useRouter();
  const now = useNow();
  const [date, setDate] = useState(() => localDateString());
  const [bookSlot, setBookSlot] = useState<{
    courtId: string;
    hours: string[];
  } | null>(null);
  const [editBookingId, setEditBookingId] = useState<string | null>(null);
  const [selection, setSelection] = useState<SlotSelection | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [releasing, setReleasing] = useState(false);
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
  const columns = data?.panel.layout ?? 4;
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

  // Each booking once, however many cells it spans.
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

  /** A selection belongs to one date, so a new date drops it. */
  function changeDate(next: string) {
    setDate(next);
    setSelection(null);
  }

  /**
   * As on Live Courts: an open slot is a single pick (a new one replaces it, the
   * same one clears it) — duration comes later, in the drawer or block dialog.
   * Maintenance slots toggle in and out of a multi-pick on one court, so a run of
   * them can be released together. Another court, or the other kind, starts over.
   */
  function pickSlot(court: ScreenCourt, seg: Segment) {
    const kind = seg.kind === "blocked" ? "blocked" : "open";
    const hours = halfHoursFromStart(seg.hour, seg.minutes);
    setSelection((current) => {
      const fresh = { courtId: court.id, code: court.code, kind, hours } as const;
      if (!current || current.courtId !== court.id || current.kind !== kind) return fresh;
      if (kind === "open") return current.hours[0] === hours[0] ? null : fresh;
      const next = some(hours, (h) => includes(current.hours, h))
        ? without(current.hours, ...hours)
        : sortBy([...current.hours, ...hours]);
      return next.length ? { ...current, hours: next } : null;
    });
  }

  async function releaseSelection() {
    if (!selection) return;
    setReleasing(true);
    await releaseBlocks(selection, date);
    setReleasing(false);
    setSelection(null);
    mutate();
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
            onClick={() => changeDate(shiftDate(date, -1))}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          {date !== localDateString(now) ? (
            <Button
              variant="outline"
              onClick={() => changeDate(localDateString())}
            >
              Today
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="icon"
            aria-label="Next day"
            onClick={() => changeDate(shiftDate(date, 1))}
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
                selection={selection}
                onOpenSlot={pickSlot}
                onOpenBooking={setEditBookingId}
              />
            ) : null}
          </div>
        )}
      </section>

      {selection && !bookSlot && !blocking ? (
        <SelectionBar
          selection={selection}
          releasing={releasing}
          onBook={() => setBookSlot({ courtId: selection.courtId, hours: selection.hours })}
          onBlock={() => setBlocking(true)}
          onRelease={releaseSelection}
          onClear={() => setSelection(null)}
        />
      ) : null}

      {selection && blocking ? (
        <BlockSlotDialog
          selection={selection}
          date={date}
          dateLabel={dateLabel(date)}
          onClose={() => setBlocking(false)}
          onBlocked={() => {
            setBlocking(false);
            setSelection(null);
            mutate();
          }}
        />
      ) : null}

      <WalkInDrawer
        open={!!bookSlot}
        onOpenChange={(open) => !open && setBookSlot(null)}
        onSaved={() => {
          setSelection(null);
          mutate();
        }}
        prefill={
          bookSlot && data
            ? {
                branchId: data.panel.branch.id,
                courtId: bookSlot.courtId,
                date,
                hours: bookSlot.hours,
              }
            : undefined
        }
      />

      {/* An existing booking opens in the same drawer's edit mode, kept separate from
          the walk-in one above so neither re-seeds the other. */}
      <WalkInDrawer
        open={!!editBookingId}
        onOpenChange={(open) => !open && setEditBookingId(null)}
        onSaved={() => mutate()}
        editBookingId={editBookingId}
      />
    </div>
  );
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
  selection,
  onOpenSlot,
  onOpenBooking,
}: {
  courts: ScreenCourt[];
  segments: Segment[][];
  firstHour: number;
  hourCount: number;
  fit: Fit;
  date: string;
  now: Date;
  selection: SlotSelection | null;
  onOpenSlot: (court: ScreenCourt, seg: Segment) => void;
  onOpenBooking: (bookingId: string) => void;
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
          const booking = seg.booking;
          const onClick =
            seg.kind === "booked" && booking
              ? () => onOpenBooking(booking.id)
              : seg.kind === "open" ||
                  // A block staff placed — not a whole court out of service,
                  // which is ended in Settings, not released here.
                  (seg.kind === "blocked" && seg.block && court.status !== "maintenance")
                ? () => onOpenSlot(court, seg)
                : undefined;
          return (
            <SegmentCell
              key={`${court.id}-${seg.start}`}
              seg={seg}
              court={court}
              past={past}
              tier={fit.tier}
              widthPx={fit.courtPx}
              heightPx={seg.span * halfPx}
              selected={
                selection?.courtId === court.id &&
                selection.kind === (seg.kind === "blocked" ? "blocked" : "open") &&
                seg.kind !== "booked" &&
                includes(selection.hours, seg.hour)
              }
              style={{
                gridColumn: `${ci + 2}`,
                gridRow: `${seg.start + 2} / span ${seg.span}`,
              }}
              onClick={onClick}
            />
          );
        }),
      )}
      {/* Current time: a line across every court, with the time in the gutter. It
          sits inside the half-hour row it falls in, so it lines up with the cells
          however the gaps fall, and lets clicks through to them. It stops at the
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
  selected,
  style,
  onClick,
}: {
  seg: Segment;
  court: ScreenCourt;
  past: boolean;
  tier: Tier;
  widthPx: number;
  heightPx: number;
  /** Picked for the selection bar (an open slot, or maintenance to release). */
  selected: boolean;
  style: React.CSSProperties;
  /** Set for open slots (pick to book), placed blocks (pick to release) and
   *  bookings (open it); a court wholly in maintenance has none. */
  onClick?: () => void;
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
      ? `${court.code} · ${seg.booking.no} · ${seg.booking.customerName}${seg.booking.phone ? ` · ${seg.booking.phone}` : ""} · ${range} · ${formatCurrency(seg.booking.total)} · ${formatEnum(seg.booking.status)}`
      : seg.kind === "blocked"
        ? `${court.code} · ${range} · Maintenance${seg.block?.reason ? ` — ${seg.block.reason}` : ""}`
        : `${court.code} · ${range} · ${seg.rate == null ? "Open" : formatCurrency(seg.rate)}`;

  // A button only when there's something to do, so maintenance stays inert.
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      aria-pressed={onClick && seg.kind !== "booked" ? selected : undefined}
      className={cn(
        "flex min-h-0 min-w-0 overflow-hidden rounded-[5px] border text-left leading-[1.3]",
        STATE_CLASS[state],
        selected && "ring-2 ring-brand-violet ring-inset",
        onClick &&
          "cursor-pointer transition-[filter] outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[#1E3FBF] focus-visible:ring-inset",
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
    </Tag>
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
          <span className="shrink-0">{booking.no}</span>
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
        <span className="shrink-0">{booking.no}</span>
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
      <span className="shrink-0 whitespace-nowrap">{booking.no}</span>
      {rest.slice(0, lines - 1)}
    </div>
  );
}
