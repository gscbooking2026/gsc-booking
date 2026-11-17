"use client";

import { useCallback, useState } from "react";
import { useSWRConfig } from "swr";
import { TopUpSheet } from "./topup-sheet";
import { TopUpConfirming, type TopUpCheckout } from "./topup-confirming";
import { useAbaPopupCheckout } from "./aba-popup-checkout";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "../_i18n/provider";
import { haptic } from "../_lib/telegram";
import { formatCurrency } from "@/lib/format";
import { Plus, Wallet } from "lucide-react";

/** Home's welcome card (2026-10-07): the customer's name on the left, their
 *  credit and a Top up button on the right, one line. Moved here from the
 *  gradient card on My Bookings, which now shows bookings only.
 *
 *  Owns the top-up in two halves: the sheet picks a package and hands off to
 *  ABA PayWay's checkout — a browser on phones, ABA's popup on Telegram
 *  Desktop/Web — and `TopUpConfirming` below the card carries the wait, on
 *  the page rather than in an overlay, so it is still there after a round
 *  trip through a browser. The popup lives here, not in the sheet, because
 *  the sheet closes the moment the checkout starts. ABA's popup returns the
 *  customer to Home (`createTopupPayment`), where this card mounts. */
export function BalanceCard({
  name,
  balance,
}: {
  name: string;
  /** Undefined while the profile loads — the name can arrive first, from
   *  Telegram itself. */
  balance: number | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [checkout, setCheckout] = useState<TopUpCheckout | null>(null);
  const { mutate } = useSWRConfig();
  const abaPopup = useAbaPopupCheckout();
  const { t } = useI18n();

  // Stable identities, not inline closures: TopUpConfirming's poll effect
  // lists these in its dependency array, and an unrelated re-render higher up
  // the tree (a parent's own state changing while this card is mounted) must
  // not change their identity and reset an in-flight 3s poll timer. `mutate`
  // from useSWRConfig() is already stable, so this only needs useCallback,
  // not a ref.
  const handleClose = useCallback(() => setOpen(false), []);
  const handleDismiss = useCallback(() => setCheckout(null), []);
  const handleRetry = useCallback(() => setOpen(true), []);
  const handleSettled = useCallback(() => {
    mutate("/api/customer/me");
  }, [mutate]);

  return (
    <>
      <div className="card-shadow-lg flex items-center justify-between gap-3 rounded-2xl border border-[#E1DDD3] bg-white p-4">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wide km:leading-normal text-[#8A8598]">
            {t("home.welcomeBack")}
          </p>
          <p className="mt-1 line-clamp-2 text-[17px] leading-tight km:leading-normal font-bold break-words text-[#16151F]">
            {name}
          </p>
        </div>
        {/* The credit side (2026-10-08): the whole soft-blue wallet panel is
            the Top up button — balance in the display face, a gradient "+"
            beside it. Dropping the "Top up" label gives the name the room it
            was losing on a 320px phone; next to "Credit" the + still reads as
            "add credit", and the tap target is the panel, not a small icon. */}
        <button
          onClick={() => {
            haptic();
            setOpen(true);
          }}
          aria-label={
            balance === undefined
              ? t("home.topUpCredit")
              : t("home.topUpCreditBalance", { amount: formatCurrency(balance) })
          }
          className="flex min-h-[52px] shrink-0 items-center gap-2.5 rounded-2xl border border-[#1E3FBF]/10 bg-[#EEF1FC] py-2 pr-2 pl-3 text-left transition-transform duration-150 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue motion-reduce:transition-none"
        >
          <span className="min-w-0">
            <span className="flex items-center gap-1 text-[10px] font-bold uppercase leading-none km:leading-normal tracking-wide text-[#5A6690]">
              <Wallet className="h-3 w-3" aria-hidden />
              {t("common.credit")}
            </span>
            {balance === undefined ? (
              <Skeleton className="mt-1 h-5 w-12 bg-[#1E3FBF]/10" />
            ) : (
              <span
                className="mt-1 block text-[22px] leading-none tabular-nums text-brand-blue"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {formatCurrency(balance)}
              </span>
            )}
          </span>
          <span
            aria-hidden
            className="brand-gradient-bg flex h-8 w-8 items-center justify-center rounded-[10px] text-white shadow-[0_6px_14px_-6px_rgba(30,63,191,0.6)]"
          >
            <Plus className="h-4 w-4" strokeWidth={3} />
          </span>
        </button>
      </div>

      {abaPopup.element}

      <TopUpSheet
        open={open}
        onClose={handleClose}
        onStarted={setCheckout}
        abaPopup={abaPopup}
      />

      <TopUpConfirming
        checkout={checkout}
        onDismiss={handleDismiss}
        // The balance shown above came from /api/customer/me — revalidate
        // that key so the hero number reflects the credits that just landed.
        onSettled={handleSettled}
        onRetry={handleRetry}
        abaPopup={abaPopup}
      />
    </>
  );
}
