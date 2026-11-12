"use client";

import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Coins, X } from "lucide-react";
import { customerPost, customerPostInTap, customerFetcher } from "../_lib/api";
import { haptic } from "../_lib/telegram";
import { isAbaDeeplink, openAbaApp, paymentOptionFor } from "./aba-checkout";
import type { AbaPopupCheckout } from "./aba-popup-checkout";
import type { TopUpCheckout } from "./topup-confirming";
import { formatCurrency } from "@/lib/format";
import { LoadingSpinner } from "./loading-spinner";
import { RadioDot } from "./payment-method-card";
import { HeadingText } from "../_i18n/heading-text";
import { useI18n } from "../_i18n/provider";
import { languageStore, translateNow } from "../_i18n/store";
import { messageFromError, messageText } from "../_i18n/ui-message";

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
 *  App. The reference opens ABA's popup on desktop; on phones
 *  `abapayDeeplink` opens the ABA app (2026-11-10). */
type CheckoutResponse = {
  tranId: string;
  amount: number;
  credits: number | null;
  expiresAt: string | null;
  abapayDeeplink?: string | null;
};

/** Extra credits a package gives over its price, to the cent. */
function bonusOf(pkg: CreditPackage): number {
  return Math.round((pkg.credits - pkg.price) * 100) / 100;
}

/** "$1" for whole dollars, "$1.50" otherwise — short enough to sit on the
 *  subtitle line after "Get $15.00 credits". */
function formatBonus(n: number): string {
  return Number.isInteger(n) ? `$${n}` : formatCurrency(n);
}

/** The package the sheet points customers at (2026-10-12): the one the
 *  admin badged as popular. Read off the badge text because that is the
 *  admin's own way of saying which package to push. It is the row the sheet
 *  opens with selected; no such badge, the first row is. */
function featuredIdOf(packages: CreditPackage[]): string | null {
  return packages.find((p) => p.badge && /popular/i.test(p.badge))?.id ?? null;
}

/** One package (2026-10-12, to the user's reference): icon chip, name and
 *  badge, "Get $15.00 credits · save $1", price on the right. "Save" rather
 *  than "+$1 free" (2026-10-13): customers read "$15 in credits +$1 free" as
 *  $16, but the bonus is already inside the $15. Since the sticky Pay button
 *  (2026-10-13) the whole row only selects, and the brand-blue treatment
 *  follows the selection — outline, tint, filled chip and badge all move to
 *  the picked row. Any other row's badge is amber, so "Popular" or "Best
 *  value" still stands out without competing with it. */
function PackageRow({
  pkg,
  selected,
  disabled,
  onPick,
  ref,
}: {
  pkg: CreditPackage;
  selected: boolean;
  disabled: boolean;
  onPick: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  const { t } = useI18n();
  const bonus = bonusOf(pkg);
  return (
    <button
      ref={ref}
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onPick}
      aria-label={t("topup.packageLabel", {
        name: pkg.name,
        badge: pkg.badge ? t("topup.packageBadge", { badge: pkg.badge }) : "",
        credits: formatCurrency(pkg.credits),
        save:
          bonus > 0
            ? t("topup.packageSave", { bonus: formatBonus(bonus) })
            : "",
        price: formatCurrency(pkg.price),
      })}
      className={`flex min-h-[72px] w-full items-center gap-3.5 rounded-2xl p-4 text-left transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none ${
        // No focus ring on the selected row (2026-10-13): the sheet focuses
        // it on open, and its blue border already marks it.
        selected
          ? "border-2 border-brand-blue bg-[#F3F4FF] shadow-[0_8px_20px_-12px_rgba(30,63,191,0.45)] outline-none"
          : "card-shadow border border-[#E1DDD3] bg-white"
      } ${disabled && !selected ? "opacity-50" : ""}`}
    >
      <span
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
          selected ? "bg-brand-blue" : "bg-[#EFF1FC]"
        }`}
      >
        <Coins
          className={`h-5 w-5 ${selected ? "text-white" : "text-brand-blue"}`}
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
                selected
                  ? "bg-brand-blue text-white"
                  : "bg-[#F6C453] text-[#4A3500]"
              }`}
            >
              {pkg.badge}
            </span>
          ) : null}
        </span>
        <span className="mt-1 block text-[12.5px] leading-snug km:leading-normal text-[#6B685F] tabular-nums">
          {/* Two unbreakable halves: a narrow phone wraps between them —
           *  never inside "Get … credits", and the dot travels with the
           *  saving. */}
          <span className="whitespace-nowrap">
            {t("topup.packageGet", { credits: formatCurrency(pkg.credits) })}
          </span>
          {bonus > 0 ? (
            <>
              {" "}
              <span className="whitespace-nowrap">
                {"· "}
                <span className="font-bold text-[#1F8A4C]">
                  {t("topup.packageSaveShort", { bonus: formatBonus(bonus) })}
                </span>
              </span>
            </>
          ) : null}
        </span>
      </span>
      <span className="shrink-0 text-[16px] font-bold text-[#16151F] tabular-nums">
        {formatCurrency(pkg.price)}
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
 * happens inside the Mini App. A row only selects (the popular one comes
 * pre-selected); the Pay button pinned to the sheet's foot (2026-10-13 — just
 * the verb, like the booking flow's) opens the checkout and closes, and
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
  const { t, heading } = useI18n();
  const { data } = useSWR<{ creditPackages: CreditPackage[] }>(
    open ? "/api/customer/credit-packages" : null,
    customerFetcher,
  );
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  /** The customer's own pick; null means "the default" (see `selected`). */
  const [pickedId, setPickedId] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const selectedRowRef = useRef<HTMLButtonElement>(null);
  /** Whether this opening has already put focus on a package row. */
  const rowFocusedRef = useRef(false);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  const closeSheet = useCallback(() => {
    setSubmittingId(null);
    // Every opening starts again from the default package.
    setPickedId(null);
    onClose();
  }, [onClose]);

  // Focus management for the Mini App's one backdrop/dialog overlay: move
  // focus into the sheet when it opens, and hand focus back to whatever had
  // it before (the "Top up" button, in practice) once it closes. Runs on
  // `open` alone; the cleanup fires on every close path, including the early
  // `if (!open) return null` below. Focus lands on the sheet itself first —
  // the packages may still be loading — and the effect below moves it on.
  useEffect(() => {
    if (!open) return;
    previouslyFocusedRef.current = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => {
      rowFocusedRef.current = false;
      previouslyFocusedRef.current?.focus?.();
    };
  }, [open]);

  // Then onto the selected package (2026-10-13, was the close button, which
  // came up ringed on open): keyboard and screen-reader users start on the
  // choice the sheet is about. Once per opening — picking another row later
  // must not pull focus around.
  const hasPackages = !!data?.creditPackages.length;
  useEffect(() => {
    if (!open || !hasPackages || rowFocusedRef.current) return;
    rowFocusedRef.current = true;
    selectedRowRef.current?.focus();
  }, [open, hasPackages]);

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
      const request = {
        creditPackageId: pkg.id,
        // Phones ask for ABA's app link, desktop for its popup (2026-11-10).
        paymentOption: paymentOptionFor(abaPopup.phone),
      };
      // iPhone (2026-11-12): the row's spinner shows, then the ABA app opens
      // from this Pay tap — iOS drops it after a normal await. See
      // customerPostInTap.
      let appOpened = false;
      const result = abaPopup.ios
        ? await customerPostInTap<CheckoutResponse>(
            "/api/customer/topup",
            request,
            (r) => {
              if (!isAbaDeeplink(r.abapayDeeplink)) return;
              try {
                appOpened = openAbaApp(r.abapayDeeplink);
              } catch {
                // Refused — ABA's QR sheet is the way to pay.
              }
            },
          )
        : await customerPost<CheckoutResponse>("/api/customer/topup", request);

      // Phones (2026-11-12): TopUpConfirming's AbaHandoff tries the ABA app
      // and opens ABA's QR sheet — no "Choose way to pay" page any more.
      // Telegram Desktop/Web (or a phone PayWay sent no link for): ABA's
      // checkout popup inside the Mini App. Either way TopUpConfirming's
      // poll settles the balance the moment ABA confirms.
      const deeplink =
        abaPopup.phone && isAbaDeeplink(result.abapayDeeplink)
          ? result.abapayDeeplink
          : null;
      if (!deeplink) abaPopup.open(result.tranId);

      onStarted({
        tranId: result.tranId,
        amount: result.amount,
        credits: result.credits,
        expiresAtMs: result.expiresAt
          ? new Date(result.expiresAt).getTime()
          : null,
        deeplink,
        appOpened,
      });
      closeSheet();
    } catch (e) {
      // A server message shows as-is; our own fallback is translated at the
      // moment it is shown.
      toast.error(
        messageText(
          messageFromError(e, "topup.startFailed"),
          languageStore.get(),
          translateNow,
        ),
      );
    } finally {
      setSubmittingId(null);
    }
  }

  const packages = data?.creditPackages ?? [];
  const featuredId = featuredIdOf(packages);
  // The pick if it is still on offer, else the popular package, else the
  // first — so Pay always has something to pay for.
  const selected =
    packages.find((p) => p.id === pickedId) ??
    packages.find((p) => p.id === featuredId) ??
    packages[0] ??
    null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
      onClick={closeSheet}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="topup-sheet-heading"
        className="card-shadow-lg flex outline-none max-h-[85vh] w-full flex-col rounded-t-3xl border-t border-[#E1DDD3] bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[#E1DDD3]" />

        <div className="flex shrink-0 items-start justify-between gap-3 px-5 pt-3">
          <div>
            <h2
              id="topup-sheet-heading"
              className="font-headline mt-1 inline-block -skew-x-3 text-[22px] leading-none uppercase text-[#16151F]"
            >
              <HeadingText heading={heading("topup.heading")} />
            </h2>
          </div>
          <button
            onClick={closeSheet}
            aria-label={t("common.close")}
            className="card-shadow flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E1DDD3] bg-white"
          >
            <X className="h-4 w-4 text-[#16151F]" />
          </button>
        </div>

        {/* Only the list scrolls; the heading and the Pay bar stay put. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 pt-4">
          {!data ? (
            <LoadingSpinner />
          ) : data.creditPackages.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-[#6B685F]">
              {t("topup.noPackages")}
            </p>
          ) : (
            <div
              role="radiogroup"
              aria-label={t("topup.packageGroup")}
              className="flex flex-col gap-2.5"
            >
              {data.creditPackages.map((pkg) => (
                <PackageRow
                  key={pkg.id}
                  pkg={pkg}
                  selected={pkg.id === selected?.id}
                  ref={pkg.id === selected?.id ? selectedRowRef : undefined}
                  disabled={submittingId !== null}
                  onPick={() => {
                    haptic();
                    setPickedId(pkg.id);
                  }}
                />
              ))}
            </div>
          )}

          {/* How it will be paid (2026-11-03): ABA KHQR, the only method a
           *  top-up takes, so it shows already selected — the booking flow's
           *  Payment Method row, with nothing to pick. */}
          {selected ? (
            <section className="mt-5">
              <h3 className="mb-2.5 text-[16px] font-bold text-[#16151F]">
                {t("payment.method")}
              </h3>
              <div role="radiogroup" aria-label={t("payment.method")}>
                <div
                  role="radio"
                  aria-checked
                  className="flex w-full items-center gap-3 rounded-2xl border border-brand-blue bg-[#F3F5FF] p-3.5"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- static 40×40 brand mark */}
                  <img
                    src="/ABA%20BANK.svg"
                    alt=""
                    width={40}
                    height={40}
                    className="h-10 w-10 shrink-0"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] leading-tight font-bold whitespace-nowrap text-[#16151F]">
                      ABA KHQR
                    </span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-[#6B685F]">
                      {t("payment.bankAppHint")}
                    </span>
                  </span>
                  <RadioDot selected />
                </div>
              </div>
            </section>
          ) : null}
        </div>

        {selected ? (
          <div className="shrink-0 border-t border-[#E1DDD3] bg-white px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <button
              onClick={() => startCheckout(selected)}
              disabled={submittingId !== null}
              className="brand-gradient-bg min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide km:leading-normal text-white transition-transform duration-150 active:scale-95 disabled:opacity-50 motion-reduce:transition-none"
            >
              {/* Just the verb (2026-10-13) — the selected row above shows
               *  the price. */}
              {submittingId !== null ? t("common.processing") : t("common.pay")}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
