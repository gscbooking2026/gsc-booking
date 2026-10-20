"use client";

import type { RefObject } from "react";
import { Landmark, Wallet } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import type { PayWith } from "@/lib/core/payment-split";

/** Payment Method (2026-10-05, after the client's reference): one white card,
 *  a full-width row per method, nothing preselected. No amount on the rows
 *  (2026-10-07) — the summary carries it. Not disabled by a short balance: it
 *  can still be picked, and the caller shows "Not enough credits balance"
 *  under Credit on Pay (`showShort`) — no shortfall line on the row
 *  (2026-10-07). `disabled` is for a change with nothing to pay (2026-10-20).
 *  Shared by the booking payment step and the modify summary (2026-10-16). */
export function PaymentMethodCard({
  payWith,
  onPick,
  creditBalance,
  showShort,
  shortRef,
  atTop = false,
  disabled = false,
}: {
  payWith: PayWith | null;
  onPick: (method: PayWith) => void;
  creditBalance: number;
  showShort: boolean;
  shortRef?: RefObject<HTMLParagraphElement | null>;
  /** First thing under the screen header (modify summary, 2026-10-16) — no
   *  top gap, as the card it replaces there had none. */
  atTop?: boolean;
  /** Shown but greyed out and unpickable — a cheaper modify, refunded to
   *  credit, has nothing to pay (user, 2026-10-20). */
  disabled?: boolean;
}) {
  return (
    <section className={atTop ? "px-5" : "mt-5 px-5"}>
      <div
        className={`card-shadow rounded-3xl border border-[#E1DDD3] bg-white p-4 ${disabled ? "opacity-50" : ""}`}
        aria-disabled={disabled || undefined}
      >
        <h2 className="mb-3 text-[16px] font-bold text-[#16151F]">
          Payment Method
        </h2>
        <div
          className="space-y-2.5"
          role="radiogroup"
          aria-label="Payment Method"
        >
          {(
            [
              {
                id: "credits",
                Icon: Wallet,
                label: "Credit",
                hint: `Balance ${formatCurrency(creditBalance)}`,
              },
              {
                id: "khqr",
                Icon: Landmark,
                label: "ABA KHQR",
                hint: "ABA or any bank app",
              },
            ] as const
          ).map(({ id, Icon, label, hint }) => {
            const isActive = payWith === id;
            const showShortRow = id === "credits" && isActive && showShort;
            return (
              <div key={id}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  aria-describedby={
                    showShortRow ? "credit-short" : undefined
                  }
                  onClick={() => onPick(id)}
                  disabled={disabled}
                  className={`flex w-full transform-gpu items-center gap-3 rounded-2xl border p-3.5 text-left transition-colors duration-150 enabled:active:scale-[0.99] ${
                    showShortRow
                      ? "border-danger-text bg-danger-bg"
                      : isActive
                        ? "border-brand-blue bg-[#F3F5FF]"
                        : "border-[#E1DDD3] bg-white"
                  }`}
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EFF1FC] text-brand-blue">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-bold whitespace-nowrap text-[#16151F]">
                      {label}
                    </span>
                    <span className="block text-[12px] text-[#6B685F]">
                      {hint}
                    </span>
                  </span>
                  <RadioDot selected={isActive} />
                </button>
                {showShortRow ? (
                  <p
                    id="credit-short"
                    ref={shortRef}
                    role="alert"
                    className="mt-1.5 px-1 text-[12px] font-bold text-danger-text"
                  >
                    Not enough credits balance
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/** Round 7's radio-dot selection control (docs/DESIGN.md → Booking flow) —
 *  a copy of book-client's, which its court list still uses. */
function RadioDot({ selected }: { selected: boolean }) {
  return (
    <span
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
        selected ? "border-brand-blue bg-brand-blue" : "border-[#E1DDD3]"
      }`}
    >
      {selected ? <span className="h-2 w-2 rounded-full bg-white" /> : null}
    </span>
  );
}
