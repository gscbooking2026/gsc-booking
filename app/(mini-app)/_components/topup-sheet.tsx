"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Coins, X } from "lucide-react";
import { customerPost, customerFetcher } from "../_lib/api";
import { haptic } from "../_lib/telegram";
import { ABA_PAYMENT_OPTION } from "./aba-checkout";
import type { AbaPopupCheckout } from "./aba-popup-checkout";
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
 *  App. Only the reference travels on, to `/pay/open` — in a browser or
 *  inside ABA's popup. */
type CheckoutResponse = {
  tranId: string;
  amount: number;
  credits: number | null;
  expiresAt: string | null;
};

/** Extra credits a package gives over its price, to the cent. */
function bonusOf(pkg: CreditPackage): number {
  return Math.round((pkg.credits - pkg.price) * 100) / 100;
}

/** "+$1" for whole dollars, "+$1.50" otherwise — short enough to sit on the
 *  subtitle line after "$15.00 in credits". */
function formatBonus(n: number): string {
  return Number.isInteger(n) ? `+$${n}` : `+${formatCurrency(n)}`;
}

/** The package the sheet points customers at (2026-10-12): the one the
 *  admin badged as popular. Read off the badge text because that is the
 *  admin's own way of saying which package to push; no such badge, no
 *  highlighted row. */
function featuredIdOf(packages: CreditPackage[]): string | null {
  return packages.find((p) => p.badge && /popular/i.test(p.badge))?.id ?? null;
}

/** One package (2026-10-12, to the user's reference): icon chip, name and
 *  badge, "$15.00 in credits · +$1 free", price on the right. The featured
 *  row is outlined and tinted in brand blue with a filled chip and badge;
 *  any other badge is amber, so "Best value" still stands out without
 *  competing with it. The whole row is the tap target. */
function PackageRow({
  pkg,
  featured,
  busy,
  disabled,
  onPick,
}: {
  pkg: CreditPackage;
  featured: boolean;
  busy: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  const bonus = bonusOf(pkg);
  const highlighted = featured || busy;
  return (
    <button
      disabled={disabled}
      onClick={onPick}
      aria-label={`${pkg.name}${pkg.badge ? `, ${pkg.badge}` : ""}: ${formatCurrency(pkg.credits)} in credits${bonus > 0 ? `, ${formatBonus(bonus)} free` : ""}, for ${formatCurrency(pkg.price)}`}
      className={`flex min-h-[72px] w-full items-center gap-3.5 rounded-2xl p-4 text-left transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none ${
        highlighted
          ? "border-2 border-brand-blue bg-[#F3F4FF] shadow-[0_8px_20px_-12px_rgba(30,63,191,0.45)]"
          : "card-shadow border border-[#E1DDD3] bg-white"
      } ${disabled && !busy ? "opacity-50" : ""}`}
    >
      <span
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
          featured ? "bg-brand-blue" : "bg-[#EFF1FC]"
        }`}
      >
        <Coins
          className={`h-5 w-5 ${featured ? "text-white" : "text-brand-blue"}`}
          aria-hidden
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[15px] font-bold leading-tight text-[#16151F]">
            {pkg.name}
          </span>
          {pkg.badge ? (
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase leading-tight tracking-wide ${
                featured
                  ? "bg-brand-blue text-white"
                  : "bg-[#F6C453] text-[#4A3500]"
              }`}
            >
              {pkg.badge}
            </span>
          ) : null}
        </span>
        <span className="mt-1 block text-[12.5px] leading-snug text-[#6B685F] tabular-nums">
          {/* Two unbreakable halves: a narrow phone wraps between them —
           *  never inside "in credits", and the dot travels with the
           *  bonus. */}
          <span className="whitespace-nowrap">
            {formatCurrency(pkg.credits)} in credits
          </span>
          {bonus > 0 ? (
            <>
              {" "}
              <span className="whitespace-nowrap">
                {"· "}
                <span className="font-bold text-[#1F8A4C]">
                  {formatBonus(bonus)} free
                </span>
              </span>
            </>
          ) : null}
        </span>
      </span>
      <span className="shrink-0 text-[16px] font-bold text-[#16151F] tabular-nums">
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
  abaPopup,
}: {
  open: boolean;
  onClose: () => void;
  /** Hands the just-created payment to whoever renders the confirming
   *  state. Called before `onClose`, so the wait is already on screen by the
   *  time the sheet is gone. */
  onStarted: (checkout: TopUpCheckout) => void;
  /** Owned by BalanceCard, which outlives this sheet. */
  abaPopup: AbaPopupCheckout;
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
      const result = await customerPost<CheckoutResponse>(
        "/api/customer/topup",
        {
          creditPackageId: pkg.id,
          paymentOption: ABA_PAYMENT_OPTION,
        },
      );

      // Telegram Desktop/Web: ABA's checkout popup inside the Mini App.
      // Phones: ABA's checkout in a real browser; this Mini App stays loaded
      // behind it, so TopUpConfirming's poll keeps running and settles the
      // balance the moment ABA confirms.
      //
      // The phone hand-off is attempted, not relied on: Telegram only
      // reliably honours `openLink` from a real tap, and this necessarily
      // runs after an `await` (the tranId doesn't exist until the POST above
      // returns). When Telegram drops it, nothing is lost: the confirming
      // card always carries the same hand-off as a button.
      abaPopup.open(result.tranId);

      onStarted({
        tranId: result.tranId,
        amount: result.amount,
        credits: result.credits,
        expiresAtMs: result.expiresAt
          ? new Date(result.expiresAt).getTime()
          : null,
      });
      onClose();
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not start the payment",
      );
    } finally {
      setSubmittingId(null);
    }
  }

  const featuredId = data ? featuredIdOf(data.creditPackages) : null;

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
              <div className="flex flex-col gap-2.5">
                {data.creditPackages.map((pkg) => (
                  <PackageRow
                    key={pkg.id}
                    pkg={pkg}
                    featured={pkg.id === featuredId}
                    busy={submittingId === pkg.id}
                    disabled={submittingId !== null}
                    onPick={() => startCheckout(pkg)}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
