"use client";

import Image from "next/image";
import { Minus, Plus } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import { MAX_ADD_ON_QUANTITY } from "@/lib/core/add-on-rules";
import { useI18n } from "../_i18n/provider";
import { haptic } from "../_lib/telegram";
import type { CustomerAddOn } from "../_lib/types";

/** Add-on id → quantity. An add-on that isn't picked has no key. */
export type AddOnPicks = Record<string, number>;

/**
 * The booking flow's Add-ons step list (2026-11-20; was a sheet on the
 * payment step, 2026-11-18): each add-on the branch offers with an Add button
 * that turns into a − n + stepper (1–10; − at 1 removes it). Picks apply as
 * they are made.
 */
export function AddOnsList({
  addOns,
  picks,
  onChange,
}: {
  addOns: CustomerAddOn[];
  picks: AddOnPicks;
  onChange: (picks: AddOnPicks) => void;
}) {
  const { t } = useI18n();

  function maxFor(id: string): number {
    return addOns.find((a) => a.id === id)?.maxQuantity ?? MAX_ADD_ON_QUANTITY;
  }

  function setQuantity(id: string, quantity: number) {
    haptic();
    const next = { ...picks };
    if (quantity <= 0) delete next[id];
    else next[id] = Math.min(quantity, maxFor(id));
    onChange(next);
  }

  return (
    <ul className="space-y-2.5">
      {addOns.map((addOn) => {
        const quantity = picks[addOn.id] ?? 0;
        return (
          <li
            key={addOn.id}
            className={`card-shadow flex items-center gap-3 rounded-2xl border p-3.5 ${
              quantity > 0
                ? "border-brand-blue bg-[#F3F5FF]"
                : "border-[#E1DDD3] bg-white"
            }`}
          >
            {addOn.imageUrl ? (
              <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-[#E1DDD3] bg-[#F4F2EC]">
                <Image src={addOn.imageUrl} alt="" fill unoptimized className="object-cover" />
              </span>
            ) : null}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] leading-tight font-bold text-[#16151F]">
                {addOn.name}
              </span>
              <span className="mt-0.5 block text-[13px] text-[#6B685F] tabular-nums">
                {addOn.priceUnit === "hour"
                  ? t("book.addOns.perHour", { price: formatCurrency(addOn.price) })
                  : formatCurrency(addOn.price)}
              </span>
            </span>
            {quantity > 0 ? (
              <span className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setQuantity(addOn.id, quantity - 1)}
                  aria-label={t("book.addOns.decrease", { name: addOn.name })}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E1DDD3] bg-white"
                >
                  <Minus className="h-4 w-4 text-[#16151F]" aria-hidden="true" />
                </button>
                <span className="w-5 text-center text-[15px] font-bold text-[#16151F] tabular-nums">
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={() => setQuantity(addOn.id, quantity + 1)}
                  disabled={quantity >= (addOn.maxQuantity ?? MAX_ADD_ON_QUANTITY)}
                  aria-label={t("book.addOns.increase", { name: addOn.name })}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E1DDD3] bg-white disabled:opacity-40"
                >
                  <Plus className="h-4 w-4 text-[#16151F]" aria-hidden="true" />
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setQuantity(addOn.id, 1)}
                className="min-h-9 shrink-0 rounded-full border border-[#E1DDD3] bg-white px-4 text-[12.5px] font-bold text-[#16151F]"
              >
                {t("book.addOns.add")}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
