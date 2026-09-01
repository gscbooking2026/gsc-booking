"use client";

import { useMemo } from "react";
import { groupBy, map, sortBy, uniq } from "lodash-es";
import { floorToHour } from "@/lib/time";
import { type CourtSnapshot, type SlotHour, SlotButton, formatHour, groupByBranch, isPastHour } from "./shared";

export function AvailabilityGrid({
  courts,
  date,
  now,
  onSlotClick,
  isSelected,
}: {
  courts: CourtSnapshot[];
  /** The board's date, as "YYYY-MM-DD" — with `now` it decides which hours have gone. */
  date: string;
  now: Date;
  onSlotClick: (court: CourtSnapshot, slot: SlotHour) => void;
  /** Whether a slot is part of the current multi-slot selection. */
  isSelected?: (court: CourtSnapshot, slot: SlotHour) => boolean;
}) {
  // Courts of different types can open different hours, so the column set is the
  // union across every visible court — a court simply has no cell for an hour it
  // doesn't open. Deliberately computed across ALL branches rather than per
  // branch: each branch gets its own table below, and a shared column set (plus
  // table-fixed, so widths don't follow each table's own content) is what keeps
  // those tables reading as one timeline instead of drifting out of step.
  //
  // Columns are one per clock hour, not per cell — a hour split into two 30-minute
  // cells on one court still gets a single column, with both halves rendered
  // side by side inside it, so the table stays aligned across courts even when
  // some have a split hour and others don't.
  const hourColumns = useMemo(
    () => sortBy(uniq(courts.flatMap((c) => map(c.hours, (h) => floorToHour(h.hour))))),
    [courts],
  );

  const branches = useMemo(() => groupByBranch(courts), [courts]);

  return (
    <div className="space-y-5">
      {map(branches, (branch) => (
        <div key={branch.id}>
          <h2 className="mb-2 text-[10px] font-bold uppercase tracking-wide text-brand-violet">{branch.name}</h2>
          <div className="overflow-x-auto rounded-[14px] border border-border bg-card p-3.5">
            <table className="w-full table-fixed border-separate border-spacing-[3px]">
              <caption className="sr-only">Court availability for {branch.name}</caption>
              <thead>
                <tr>
                  <th className="w-[150px] px-2 pb-1 text-left text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                    Court
                  </th>
                  {map(hourColumns, (hour) => {
                    const { display, meridiem, full } = formatHour(hour);
                    return (
                      <th key={hour} className="pb-1.5 text-center font-semibold" title={full}>
                        <div className="text-[12.5px] leading-none text-foreground">{display}</div>
                        <div className="mt-[3px] text-[8.5px] font-bold uppercase leading-none tracking-wide text-muted-foreground">
                          {meridiem}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {map(branch.courts, (court) => {
                  const cellsByHour = groupBy(court.hours, (h) => floorToHour(h.hour));
                  // No per-row rate: every cell carries its own price now, and one
                  // figure taken from the first hour would contradict the cells beside
                  // it on a court whose peak and off-peak rates differ.
                  const offline = court.status !== "active";
                  return (
                    <tr key={court.id}>
                      <td className="px-2 py-1 align-middle">
                        <div className="text-[12.5px] font-semibold leading-tight">{court.code}</div>
                        {offline ? (
                          <div className="text-[9.5px] font-bold uppercase leading-tight tracking-wide text-pending-text">
                            Under maintenance
                          </div>
                        ) : (
                          <div className="text-[10.5px] leading-tight text-muted-foreground">
                            {court.courtType.name}
                          </div>
                        )}
                      </td>
                      {map(hourColumns, (hour) => {
                        const cells = cellsByHour[hour];
                        if (!cells) {
                          return <td key={hour} className="h-9 rounded-md" aria-hidden />;
                        }
                        // A split hour renders both 30-minute halves side by side in
                        // the one column, each independently clickable/selectable —
                        // same mechanics as the Court view's flex-wrap cells.
                        return (
                          <td key={hour} className="p-0">
                            <div className="flex h-9 gap-px">
                              {map(cells, (slot) => (
                                <div key={slot.hour} className="min-w-0 flex-1">
                                  <SlotButton
                                    slot={slot}
                                    dense
                                    offline={offline}
                                    past={isPastHour(date, slot.hour, now, slot.durationMinutes)}
                                    selected={isSelected?.(court, slot)}
                                    onClick={() => onSlotClick(court, slot)}
                                  />
                                </div>
                              ))}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
