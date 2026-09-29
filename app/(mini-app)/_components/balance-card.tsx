"use client";

import { useCallback, useState } from "react";
import { useSWRConfig } from "swr";
import { TopUpSheet } from "./topup-sheet";
import { TopUpConfirming, type TopUpCheckout } from "./topup-confirming";
import { useAbaPopupCheckout } from "./aba-popup-checkout";

/** The brand card: the one solid-gradient fill on My Bookings, with the
 *  balance as its hero number in the display face. Lives here, not Home —
 *  the mockup's screen 01 has no balance card at all.
 *
 *  Owns the top-up in two halves: the sheet picks a package and hands off to
 *  ABA PayWay's checkout — a browser on phones, ABA's popup on Telegram
 *  Desktop/Web — and `TopUpConfirming` below the card carries the wait, on
 *  the page rather than in an overlay, so it is still there after a round
 *  trip through a browser. The popup lives here, not in the sheet, because
 *  the sheet closes the moment the checkout starts. */
export function BalanceCard({ balance }: { balance: number }) {
  const [open, setOpen] = useState(false);
  const [checkout, setCheckout] = useState<TopUpCheckout | null>(null);
  const { mutate } = useSWRConfig();
  const abaPopup = useAbaPopupCheckout();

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
      <div className="brand-gradient-bg card-shadow-lg mx-5 rounded-3xl p-5 text-white">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide opacity-80">
              Credit balance
            </p>
            <p
              className="mt-1 text-[34px] leading-none"
              style={{ fontFamily: "var(--font-display)" }}
            >
              ${balance.toFixed(2)}
            </p>
          </div>
          <button
            onClick={() => setOpen(true)}
            className="shrink-0 rounded-full border border-white/40 bg-white/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide"
          >
            Top up
          </button>
        </div>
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
