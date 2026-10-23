"use client";

import type { RefObject } from "react";
import { Landmark, Wallet } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import type { PayWith } from "@/lib/core/payment-split";
import { useI18n } from "../_i18n/provider";

/** Payment Method (2026-10-05, after the client's reference): one white card,
 *  a full-width row per method, nothing preselected. No amount on the rows
 *  (2026-10-07) — the summary carries it. Not disabled by a short balance: it
 *  can still be picked, and the caller shows "Not enough credits balance"
 *  under Credit on Pay (`showShort`) — no shortfall line on the row
 *  (2026-10-07). */
export function PaymentMethodCard({
  payWith,
  onPick,
  creditBalance,
  showShort,
  shortRef,
}: {
  payWith: PayWith | null;
  onPick: (method: PayWith) => void;
  creditBalance: number;
  showShort: boolean;
  shortRef?: RefObject<HTMLParagraphElement | null>;
}) {
  const { t } = useI18n();
  return (
    <section className="mt-5 px-5">
      <div className="card-shadow rounded-3xl border border-[#E1DDD3] bg-white p-4">
        <h2 className="mb-3 text-[16px] font-bold text-[#16151F]">
          {t("payment.method")}
        </h2>
        <div
          className="space-y-2.5"
          role="radiogroup"
          aria-label={t("payment.method")}
        >
          {(
            [
              {
                id: "credits",
                Icon: Wallet,
                label: t("common.credit"),
                hint: t("payment.balance", {
                  amount: formatCurrency(creditBalance),
                }),
              },
              {
                id: "khqr",
                Icon: Landmark,
                label: "ABA KHQR",
                hint: t("payment.bankAppHint"),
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
                    {t("payment.creditShort")}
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
