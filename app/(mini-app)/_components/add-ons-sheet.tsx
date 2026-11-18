"use client";

import { useEffect, useRef } from "react";
import { Minus, Plus, X } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import { MAX_ADD_ON_QUANTITY } from "@/lib/core/add-on-rules";
import { useI18n } from "../_i18n/provider";
import { haptic } from "../_lib/telegram";
import type { CustomerAddOn } from "../_lib/types";

/** Add-on id → quantity. An add-on that isn't picked has no key. */
export type AddOnPicks = Record<string, number>;

/**
 * The payment step's Add-ons sheet (2026-11-18): each add-on the branch
 * offers with an Add button that turns into a − n + stepper (1–10; − at 1
 * removes it), and a Done bar with what they add up to. Picks apply as they
 * are made — Done, ✕ and the backdrop all just close it.
 */
export function AddOnsSheet({
  open,
  addOns,
  picks,
  bookingHours,
  onChange,
  onClose,
}: {
  open: boolean;
  addOns: CustomerAddOn[];
  picks: AddOnPicks;
  /** The picked duration in hours — prices the per-hour add-ons. */
  bookingHours: number;
  onChange: (picks: AddOnPicks) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeButtonRef.current?.focus();
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  function setQuantity(id: string, quantity: number) {
    haptic();
    const next = { ...picks };
    if (quantity <= 0) delete next[id];
    else next[id] = Math.min(quantity, MAX_ADD_ON_QUANTITY);
    onChange(next);
  }

  const total =
    Math.round(
      addOns.reduce(
        (sum, a) =>
          sum +
          a.price * (picks[a.id] ?? 0) * (a.priceUnit === "hour" ? bookingHours : 1),
        0,
      ) * 100,
    ) / 100;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-ons-sheet-heading"
        className="card-shadow-lg flex max-h-[85vh] w-full max-w-[430px] flex-col rounded-t-3xl border-t border-[#E1DDD3] bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[#E1DDD3]" />

        <div className="flex items-center justify-between gap-3 px-5 pt-3">
          <h2
            id="add-ons-sheet-heading"
            className="text-[16px] font-bold text-[#16151F]"
          >
            {t("book.addOns.title")}
          </h2>
          <button
            ref={closeButtonRef}
            onClick={onClose}
            aria-label={t("common.close")}
            className="card-shadow flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E1DDD3] bg-white"
          >
            <X className="h-4 w-4 text-[#16151F]" aria-hidden="true" />
          </button>
        </div>

        <ul className="mt-3 flex-1 space-y-2.5 overflow-y-auto px-5 pb-3">
          {addOns.map((addOn) => {
            const quantity = picks[addOn.id] ?? 0;
            return (
              <li
                key={addOn.id}
                className={`flex items-center gap-3 rounded-2xl border p-3.5 ${
                  quantity > 0
                    ? "border-brand-blue bg-[#F3F5FF]"
                    : "border-[#E1DDD3] bg-white"
                }`}
              >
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
                      onClick={() => setQuantity(addOn.id, quantity + 1)}
                      disabled={quantity >= MAX_ADD_ON_QUANTITY}
                      aria-label={t("book.addOns.increase", { name: addOn.name })}
                      className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E1DDD3] bg-white disabled:opacity-40"
                    >
                      <Plus className="h-4 w-4 text-[#16151F]" aria-hidden="true" />
                    </button>
                  </span>
                ) : (
                  <button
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

        <div className="shrink-0 border-t border-[#E1DDD3] px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <button
            onClick={() => {
              haptic();
              onClose();
            }}
            className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white tabular-nums"
          >
            {t("book.addOns.done", { amount: formatCurrency(total) })}
          </button>
        </div>
      </div>
    </div>
  );
}
