"use client";

import { useState } from "react";
import { find, map, some } from "lodash-es";
import { ChevronsUpDown, Minus, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { formatCurrency } from "@/lib/format";
import {
  MAX_ADD_ON_QUANTITY,
  addOnAmount,
  type AddOnPriceUnit,
} from "@/lib/core/add-on-rules";

/** What the drawer sends: which add-on, how many — never a price. */
export type AddOnPick = { addOnId: string; quantity: number };

/** An add-on the branch offers, as /api/admin/bookings/add-ons returns it. */
export type AddOnOption = {
  id: string;
  name: string;
  price: number;
  couponApplicable: boolean;
  priceUnit: AddOnPriceUnit;
};

/** A picked add-on, priced for display (the server re-prices on save). */
export type AddOnRow = AddOnOption & {
  quantity: number;
  amount: number;
  /** Booking hours charged; null for a per-booking add-on. */
  hours: number | null;
};

/** "$5.00", or "$5.00/h" for a per-hour add-on. */
export function addOnPriceLabel(a: Pick<AddOnOption, "price" | "priceUnit">): string {
  return a.priceUnit === "hour" ? `${formatCurrency(a.price)}/h` : formatCurrency(a.price);
}

/**
 * The walk-in drawer's Add-ons field (2026-11-18): one line, like a select.
 * The field shows what's picked as chips ("Ball machine", "Racket ×2"); picking,
 * quantity and removing all happen in the dropdown — Add, then − n + (− at 1
 * removes). The summary card carries the money, so no rows or total here.
 */
export function AddOnPicker({
  options,
  rows,
  onChange,
}: {
  options: AddOnOption[];
  rows: AddOnRow[];
  onChange: (picks: AddOnPick[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const picks = map(rows, (r) => ({ addOnId: r.id, quantity: r.quantity }));
  // What the branch offers, plus anything the booking already has that it no
  // longer offers (turned off since) — so it can still be changed or removed.
  const listed = [
    ...options,
    ...rows.filter((r) => !some(options, (o) => o.id === r.id)),
  ];

  function quantityOf(id: string): number {
    return find(picks, (p) => p.addOnId === id)?.quantity ?? 0;
  }

  /** 0 removes it; from 0 adds it. */
  function setQuantity(id: string, quantity: number) {
    if (quantity <= 0) {
      onChange(picks.filter((p) => p.addOnId !== id));
    } else if (quantityOf(id) === 0) {
      onChange([...picks, { addOnId: id, quantity }]);
    } else {
      onChange(map(picks, (p) => (p.addOnId === id ? { ...p, quantity } : p)));
    }
  }


  return (
    <div className="space-y-1.5">
      <Label>Add-ons</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-9 w-full justify-between px-1 py-1 font-normal"
            />
          }
        >
          {/* Names only, as chips — the court summary box carries the prices. */}
          {rows.length ? (
            <span className="flex min-w-0 flex-wrap gap-1">
              {map(rows, (r) => (
                <Badge
                  key={r.id}
                  // Same blue as the drawer's selected ButtonGroup option.
                  className="h-6.5 rounded-md bg-brand-blue px-2.5 text-[12.5px] font-semibold text-white"
                >
                  {r.quantity > 1 ? `${r.name} ×${r.quantity}` : r.name}
                </Badge>
              ))}
            </span>
          ) : (
            <span className="min-w-0 truncate px-1.5 text-[13px] text-[#8A8598]">
              Select add-ons
            </span>
          )}
          <ChevronsUpDown className="mr-1.5 h-4 w-4 shrink-0 opacity-50" />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--anchor-width) p-0">
          <Command>
            <CommandInput placeholder="Search add-ons…" />
            <CommandList>
              <CommandEmpty>No matching add-ons.</CommandEmpty>
              {map(listed, (a) => {
                const qty = quantityOf(a.id);
                return (
                  <CommandItem
                    key={a.id}
                    value={a.id}
                    keywords={[a.name]}
                    // Enter / click on the row adds it; the stepper does the rest.
                    onSelect={() => qty === 0 && setQuantity(a.id, 1)}
                  >
                    <span className="min-w-0 flex-1 truncate text-[13px]">{a.name}</span>
                    <span className="shrink-0 text-[12.5px] tabular-nums text-[#6B685F]">
                      {addOnPriceLabel(a)}
                    </span>
                    {qty === 0 ? (
                      <span className="w-[84px] shrink-0 text-right text-[12px] font-semibold text-[#1E3FBF]">
                        Add
                      </span>
                    ) : (
                      <span
                        className="flex w-[84px] shrink-0 items-center justify-end gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          type="button"
                          variant="outline"
                          size="icon-xs"
                          onClick={() => setQuantity(a.id, qty - 1)}
                          aria-label={qty === 1 ? `Remove ${a.name}` : `One fewer ${a.name}`}
                        >
                          <Minus />
                        </Button>
                        <span className="w-5 text-center text-[12.5px] font-semibold tabular-nums">
                          {qty}
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon-xs"
                          disabled={qty >= MAX_ADD_ON_QUANTITY}
                          onClick={() => setQuantity(a.id, qty + 1)}
                          aria-label={`One more ${a.name}`}
                        >
                          <Plus />
                        </Button>
                      </span>
                    )}
                  </CommandItem>
                );
              })}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/**
 * Prices the drawer's picks for display, the way `updateBooking` will: an
 * add-on the booking already has keeps its booked name/price/coupon flag,
 * anything else is priced from the branch's current list. Picks that match
 * neither (e.g. the branch changed) are dropped. Per-hour add-ons are priced
 * for `bookingHours` — the drawer's current duration.
 */
export function addOnRowsFor(
  picks: AddOnPick[],
  options: AddOnOption[],
  booked: AddOnOption[],
  bookingHours: number,
): AddOnRow[] {
  const rows: AddOnRow[] = [];
  for (const p of picks) {
    const a =
      find(booked, (b) => b.id === p.addOnId) ??
      find(options, (o) => o.id === p.addOnId);
    if (!a) continue;
    rows.push({
      ...a,
      quantity: p.quantity,
      amount: addOnAmount(a.price, p.quantity, a.priceUnit, bookingHours),
      hours: a.priceUnit === "hour" ? bookingHours : null,
    });
  }
  return rows;
}
