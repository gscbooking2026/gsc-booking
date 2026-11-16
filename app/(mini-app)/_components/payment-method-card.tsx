"use client";

import type { RefObject } from "react";
import { Wallet } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import type { PayWith } from "@/lib/core/payment-split";
import { useI18n } from "../_i18n/provider";

/** Payment Method (2026-10-05, after the client's reference): one white card,
 *  a full-width row per method, nothing preselected. No amount on the rows
 *  (2026-10-07) — the summary carries it. Not disabled by a short balance: it
 *  can still be picked, and the caller shows "Not enough credits balance"
 *  under Credit on Pay (`showShort`) — no shortfall line on the row
 *  (2026-10-07). Rows follow the client's standard method row (2026-10-26):
 *  40×40 icon tile, bold title over a grey subtitle — radio dot kept on the
 *  right, not the reference's chevron, since this is a pick-then-Pay.
 *  Methods listed alphabetically (2026-10-26): ABA KHQR, then Credit. */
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
                id: "khqr",
                icon: (
                  // eslint-disable-next-line @next/next/no-img-element -- static 40×40 brand mark
                  <img
                    src="/ABA%20BANK.svg"
                    alt=""
                    width={40}
                    height={40}
                    className="h-10 w-10"
                  />
                ),
                label: "ABA KHQR",
                hint: t("payment.bankAppHint"),
              },
              {
                id: "credits",
                icon: (
                  <span className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[#EFF1FC] text-brand-blue">
                    <Wallet className="h-5 w-5" aria-hidden="true" />
                  </span>
                ),
                label: t("common.credit"),
                hint: t("payment.balance", {
                  amount: formatCurrency(creditBalance),
                }),
              },
            ] as const
          ).map(({ id, icon, label, hint }) => {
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
                  <span className="shrink-0">{icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] leading-tight font-bold whitespace-nowrap text-[#16151F]">
                      {label}
                    </span>
                    <span className="mt-0.5 block truncate text-[13px] leading-snug text-[#6B685F]">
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
 *  a copy of book-client's, which its court list still uses. Also on the
 *  top-up sheet's payment row. */
export function RadioDot({ selected }: { selected: boolean }) {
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
