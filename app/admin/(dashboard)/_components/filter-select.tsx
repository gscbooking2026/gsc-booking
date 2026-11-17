"use client";

import { map } from "lodash-es";
import type { LucideIcon } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

/**
 * One "All X / a specific X" dropdown in an admin filter bar — Live Courts
 * (branch, court type, sport) and Bookings (branch, sport; moved here
 * 2026-10-13 so both lists share it). The leading icon tells them apart at a
 * glance — same-width grey pills in a row otherwise read as one
 * undifferentiated control — and a narrowed filter picks up the brand accent
 * so it's obvious the list is showing a subset. `FilterChips` in
 * live-courts-client.tsx is the flat alternative.
 */
export function FilterSelect({
  value,
  onChange,
  allValue,
  allLabel,
  options,
  icon: Icon,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  allValue: string;
  allLabel: string;
  options: { id: string; name: string }[];
  icon: LucideIcon;
  /** Bookings passes `h-9!` to line up with its 36px search box. */
  className?: string;
}) {
  const active = value !== allValue;

  return (
    <Select
      value={value}
      onValueChange={(v) => v && onChange(v)}
      items={{
        [allValue]: allLabel,
        ...Object.fromEntries(map(options, (o) => [o.id, o.name])),
      }}
    >
      <SelectTrigger
        className={cn(
          "w-[170px] text-[12.5px] font-medium",
          active
            ? "border-brand-violet/45 bg-[#EDE8FB] text-brand-violet [&_svg]:text-brand-violet"
            : "[&_svg]:text-muted-foreground",
          className,
        )}
      >
        <Icon className="size-3.5" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={allValue}>{allLabel}</SelectItem>
        {map(options, (o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
