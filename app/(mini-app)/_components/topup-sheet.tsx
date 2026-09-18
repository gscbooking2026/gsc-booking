"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Coins, X } from "lucide-react";
import { customerPost, customerFetcher } from "../_lib/api";
import { haptic, openExternal } from "../_lib/telegram";
import { ABA_PAYMENT_OPTION, checkoutBridgeUrl } from "./aba-checkout";
import type { TopUpCheckout } from "./topup-confirming";
import { formatCurrency } from "@/lib/format";
import { LoadingSpinner } from "./loading-spinner";

type CreditPackage = {
  id: string;
  name: string;
  credits: number;
  price: number;
  badge: string | null;
};

/** What POST /api/customer/topup answers. `qrString`/`checkoutQrUrl` are
 *  still in that response and deliberately unread here: the KHQR is ABA's to
 *  draw on its own checkout page now, not ours to render inside the Mini
 *  App. Only the reference travels on, to `/pay/open`. */
type CheckoutResponse = {
  tranId: string;
  amount: number;
  credits: number | null;
};

/** The Round 7 selection-card body shared by every bordered list in the Mini
 *  App (book-client.tsx's court/payment-method rows, booking-card.tsx) —
 *  icon chip, title + optional badge, subtitle, trailing value. */
function PackageRow({
  pkg,
  busy,
  disabled,
  onPick,
}: {
  pkg: CreditPackage;
  busy: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      disabled={disabled}
      onClick={onPick}
      className={`card-shadow flex w-full items-center gap-3 rounded-2xl border p-3.5 text-left disabled:opacity-50 ${
        busy ? "border-brand-blue bg-[#F3F5FF]" : "border-[#E1DDD3] bg-white"
      }`}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF1FC]">
        <Coins className="h-4.5 w-4.5 text-brand-blue" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="text-[13.5px] font-bold text-[#16151F]">{pkg.name}</span>
          {pkg.badge ? (
            <span className="shrink-0 rounded-full bg-[#EFF1FC] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-blue">
              {pkg.badge}
            </span>
          ) : null}
        </span>
        <span className="mt-0.5 block text-[11.5px] text-[#6B685F]">
          {formatCurrency(pkg.credits)} in credits
        </span>
      </span>
      <span className="shrink-0 text-[14px] font-bold text-[#16151F]">
        {busy ? "…" : formatCurrency(pkg.price)}
      </span>
    </button>
  );
}

/**
 * Which package, and nothing else.
 *
 * This sheet used to be the whole top-up: pick a package, then scan a KHQR we
 * drew ourselves and wait here for the poll. The payment is now taken at ABA
 * PayWay's own checkout instead, so picking a package is the last thing that
 * happens inside the Mini App — the sheet opens the checkout and closes, and
 * `TopUpConfirming` on the screen behind it carries the wait. Nothing that
 * has to survive the trip out to a browser lives in here any more, which is
 * the reason an overlay is still an acceptable home for this half: it is over
 * in one tap.
 *
 * Styled as a bottom sheet — the one backdrop/overlay pattern the Customer
 * Design System allows (docs/DESIGN.md → Application Rules: "Never open a
 * modal on top of another modal," implying one at a time is fine), reusing
 * the same tokens, radii, and Anton headline treatment as every other Mini
 * App screen rather than inventing a new surface.
 */
export function TopUpSheet({
  open,
  onClose,
  onStarted,
}: {
  open: boolean;
  onClose: () => void;
  /** Hands the just-created payment to whoever renders the confirming
   *  state. Called before `onClose`, so the wait is already on screen by the
   *  time the sheet is gone. */
  onStarted: (checkout: TopUpCheckout) => void;
}) {
  const { data } = useSWR<{ creditPackages: CreditPackage[] }>(
    open ? "/api/customer/credit-packages" : null,
    customerFetcher,
  );
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  const closeSheet = useCallback(() => {
    setSubmittingId(null);
    onClose();
  }, [onClose]);

  // Focus management for the Mini App's one backdrop/dialog overlay: move
  // focus onto the sheet when it opens (the close button — every other
  // control is a package row), and hand focus back to whatever had it before
  // (the "Top up" button, in practice) once it closes. Runs on `open` alone;
  // the cleanup fires on every close path, including the early
  // `if (!open) return null` below.
  useEffect(() => {
    if (!open) return;
    previouslyFocusedRef.current = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();
    return () => {
      previouslyFocusedRef.current?.focus?.();
    };
  }, [open]);

  // Escape closes the sheet exactly like the close button. Desktop Telegram
  // is a real surface for this component, so this isn't a keyboard-only
  // nicety.
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") closeSheet();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, closeSheet]);

  if (!open) return null;

  async function startCheckout(pkg: CreditPackage) {
    haptic();
    setSubmittingId(pkg.id);
    try {
      const result = await customerPost<CheckoutResponse>("/api/customer/topup", {
        creditPackageId: pkg.id,
        paymentOption: ABA_PAYMENT_OPTION,
      });

      // Straight out of the WebView and into ABA's checkout in a real
      // browser. This Mini App stays loaded behind that browser, so
      // TopUpConfirming's poll keeps running and settles the balance the
      // moment ABA confirms — with no return trip to survive.
      //
      // Attempted, not relied on. Telegram only reliably honours `openLink`
      // from a real tap, and this necessarily runs after an `await` — the
      // tranId it opens does not exist until the POST above comes back (the
      // same constraint book-client.tsx's confirmBooking documents). When
      // Telegram drops it, nothing fails and nothing is lost: the confirming
      // card always carries the same hand-off as a button, and its copy is
      // written to read correctly whether or not the checkout opened by
      // itself.
      openExternal(checkoutBridgeUrl(window.location.origin, result.tranId));

      onStarted({
        tranId: result.tranId,
        amount: result.amount,
        credits: result.credits,
      });
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not start the payment");
    } finally {
      setSubmittingId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
      onClick={closeSheet}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="topup-sheet-heading"
        className="card-shadow-lg max-h-[85vh] w-full overflow-y-auto rounded-t-3xl border-t border-[#E1DDD3] bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[#E1DDD3]" />

        <div className="flex items-start justify-between gap-3 px-5 pt-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-[#8A8598]">
              Pay with ABA PayWay
            </p>
            <h2
              id="topup-sheet-heading"
              className="mt-1 inline-block -skew-x-3 text-[22px] leading-none uppercase text-[#16151F]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Top up <span className="brand-gradient-text">credits</span>
            </h2>
          </div>
          <button
            ref={closeButtonRef}
            onClick={closeSheet}
            aria-label="Close"
            className="card-shadow flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E1DDD3] bg-white"
          >
            <X className="h-4 w-4 text-[#16151F]" />
          </button>
        </div>

        <div className="px-5 pb-6 pt-4">
          {!data ? (
            <LoadingSpinner />
          ) : data.creditPackages.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-[#6B685F]">
              No top-up packages are available right now.
            </p>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                {data.creditPackages.map((pkg) => (
                  <PackageRow
                    key={pkg.id}
                    pkg={pkg}
                    busy={submittingId === pkg.id}
                    disabled={submittingId !== null}
                    onPick={() => startCheckout(pkg)}
                  />
                ))}
              </div>
              {/* Says where the tap leads before it is taken — the next thing
               *  the customer sees is a browser leaving Telegram, which is
               *  alarming unannounced. */}
              <p className="mt-3.5 text-center text-[12px] text-[#6B685F]">
                Choosing a package opens the ABA PayWay checkout.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
