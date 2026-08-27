"use client";

import { useMemo } from "react";
import { map, sortBy, uniq } from "lodash-es";
import { type CourtSnapshot, type SlotHour, SlotButton, formatHour } from "./shared";

export function AvailabilityGrid({
  courts,
  onSlotClick,
}: {
  courts: CourtSnapshot[];
  onSlotClick: (court: CourtSnapshot, slot: SlotHour) => void;
}) {
  // Courts of different types can open different hours, so the column set is the
  // union across every visible court — a court simply has no cell for an hour it
  // doesn't open.
  const hourColumns = useMemo(
    () => sortBy(uniq(courts.flatMap((c) => map(c.hours, (h) => h.hour)))),
    [courts],
  );

  // The row label is just the court code, so without a branch heading two courts
  // from different venues read as neighbours. The snapshot already arrives ordered
  // by branch name then code — a Map keeps that order, where groupBy's numeric-ish
  // keys would re-sort it.
  const branches = useMemo(() => {
    const groups = new Map<string, { id: string; name: string; courts: CourtSnapshot[] }>();
    for (const court of courts) {
      const group = groups.get(court.branch.id);
      if (group) group.courts.push(court);
      else groups.set(court.branch.id, { id: court.branch.id, name: court.branch.name, courts: [court] });
    }
    return [...groups.values()];
  }, [courts]);

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-[3px]">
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
        {map(branches, (branch) => (
          <tbody key={branch.id}>
            <tr>
              <th
                colSpan={hourColumns.length + 1}
                scope="colgroup"
                className="px-2 pb-1 pt-3 text-left text-[10px] font-bold uppercase tracking-wide text-brand-violet"
              >
                {branch.name}
              </th>
            </tr>
            {map(branch.courts, (court) => {
              const byHour = new Map(map(court.hours, (h) => [h.hour, h] as const));
              const rate = court.hours[0]?.fullCourtRate ?? court.hours[0]?.perPersonRate ?? null;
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
                        {rate ? `$${Number(rate).toFixed(2)}/hr` : court.courtType.name}
                      </div>
                    )}
                  </td>
                  {map(hourColumns, (hour) => {
                    const slot = byHour.get(hour);
                    if (!slot) {
                      return <td key={hour} className="h-9 rounded-md" aria-hidden />;
                    }
                    return (
                      <td key={hour} className="p-0">
                        <SlotButton slot={slot} dense disabled={offline} onClick={() => onSlotClick(court, slot)} />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}
