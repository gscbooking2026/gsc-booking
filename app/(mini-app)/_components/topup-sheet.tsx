"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Coins, Smartphone, X } from "lucide-react";
import { CustomerFetchError, customerFetcher, customerPost } from "../_lib/api";
import { getWebApp, haptic } from "../_lib/telegram";
import { formatCurrency } from "@/lib/format";
import { LoadingSpinner } from "./loading-spinner";

type CreditPackage = {
  id: string;
  name: string;
  credits: number;
  price: number;
  badge: string | null;
};

type Checkout = {
  tranId: string;
  amount: number;
  // Nullable through the resumed-checkout path (see the resume effect
  // below) — `credits` is never rendered for a resumed checkout today, but
  // defaulting the absence to 0 here would reintroduce the exact
  // null-becomes-0 conflation settlePayment's own creditsGranted guard
  // exists to prevent (lib/core/payments.ts), in the one client-side place
  // a future reader would trust this field.
  credits: number | null;
  qrString?: string;
  checkoutQrUrl?: string;
  abapayDeeplink?: string;
};

type PollResult = {
  status: string;
  credits: number | null;
};

type OpenPaymentResult = {
  payment: { tranId: string; amount: number; credits: number | null } | null;
};

/**
 * Whether a poll's error is a definitive, server-authored verdict — as
 * opposed to a transient failure that must keep polling.
 *
 * The poll route (app/api/customer/payments/[tranId]/route.ts) maps exactly
 * one thing to a real 500: a thrown `PaymentError`, which today only ever
 * carries status 500 (settlePayment's missing-creditsGranted guard). Every
 * other failure on that path — PayWay's own check-transaction endpoint
 * blipping mid-poll (`PaywayError`, code "transport"), or anything else that
 * isn't a `PaymentError` — is caught by the route and answered as 503, a
 * fixed literal body, specifically so it lands outside this function and the
 * poll keeps going. A bare network failure (no response at all — a dropped
 * connection) throws something other than `CustomerFetchError`, with no
 * `status` at all, and must keep polling too: exported so both halves are
 * unit-testable without rendering the component.
 */
export function isDefinitivePollFailure(e: unknown): e is CustomerFetchError {
  return e instanceof CustomerFetchError && e.status === 500;
}

/** How often the Mini App asks whether the payment landed. The webhook
 *  (app/api/payments/aba/callback) is the primary path; this is the one that
 *  works when the customer is still looking at the screen, and the only one
 *  that works in local development where PayWay cannot reach localhost. */
const POLL_INTERVAL_MS = 3000;

/** ABA hands back a QR to scan and/or a deeplink into its own app depending
 *  on which `paymentOption` was requested. Telegram's WebApp SDK reports
 *  `platform` (docs/screens reference, `_lib/telegram.ts`) — "ios"/"android"
 *  is the phone build where a deeplink can actually hand off to an installed
 *  app; everything else (desktop Telegram, the browser) can only scan a code,
 *  so it gets the KHQR option instead. */
export function isMobileTelegram(): boolean {
  const platform = getWebApp()?.platform;
  return platform === "ios" || platform === "android";
}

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
 * Replaces balance-card.tsx's placeholder toast with a real ABA PayWay
 * checkout: pick a package, scan the KHQR code or hand off to the ABA app,
 * and wait for the poll (or the webhook, whichever lands first) to confirm
 * it. Styled as a bottom sheet — the one backdrop/overlay pattern the
 * Customer Design System allows (docs/DESIGN.md → Application Rules: "Never
 * open a modal on top of another modal," implying one at a time is fine),
 * reusing the same tokens, radii, and Anton headline treatment as every
 * other Mini App screen rather than inventing a new surface.
 */
export function TopUpSheet({
  open,
  onClose,
  onSettled,
}: {
  open: boolean;
  onClose: () => void;
  onSettled: () => void;
}) {
  const { data } = useSWR<{ creditPackages: CreditPackage[] }>(
    open ? "/api/customer/credit-packages" : null,
    customerFetcher,
  );
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  // Set when a poll reads `expired` back — claimable for a top-up (the
  // customer's money already left their account inside PayWay's lifetime;
  // see claimableStatesFor in lib/core/payments.ts), so this is a reason to
  // keep polling more calmly, never a reason to stop.
  const [stillConfirming, setStillConfirming] = useState(false);

  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  // Guards the resume lookup below to exactly one attempt per time the sheet
  // is open, so choosing "a different package" (which also clears
  // `checkout`) doesn't immediately resurrect the payment just abandoned.
  const resumeAttemptedRef = useRef(false);

  const closeSheet = useCallback(() => {
    setCheckout(null);
    setSubmittingId(null);
    setStillConfirming(false);
    onClose();
  }, [onClose]);

  // Focus management for the Mini App's first backdrop/dialog overlay: move
  // focus onto the sheet when it opens (the close button — every other
  // control is a step away depending on which state the sheet is in), and
  // hand focus back to whatever had it before (the "Top up" button, in
  // practice) once it closes. Runs on `open` alone; the cleanup fires on
  // every close path, including the early `if (!open) return null` below.
  useEffect(() => {
    if (!open) return;
    previouslyFocusedRef.current = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();
    return () => {
      previouslyFocusedRef.current?.focus?.();
    };
  }, [open]);

  // Escape closes the sheet exactly like the close button — including
  // mid-checkout. Desktop Telegram (where the QR is actually scanned, not
  // the deeplink) is a real surface for this component, so this isn't a
  // keyboard-only nicety.
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") closeSheet();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, closeSheet]);

  // Resume-on-mount: the server, not this component's state, is the source
  // of truth for "do I have an unsettled top-up?" The mobile checkout path
  // hands off to the ABA app via `window.location.assign`, which navigates
  // away from the Mini App entirely — when the customer comes back, this
  // component may well have remounted clean, and `checkout` (never persisted
  // anywhere else) is gone. Without this, nothing would ever poll that
  // payment again: the push-back webhook's hash order is still unverified
  // against real ABA traffic (docs/RUNNING.md), so it cannot be assumed to
  // be the sole remaining path. Runs at most once per time the sheet opens
  // (resumeAttemptedRef), so abandoning a checkout via "Choose a different
  // package" doesn't immediately resurrect it.
  useEffect(() => {
    if (!open) {
      resumeAttemptedRef.current = false;
      return;
    }
    if (checkout || resumeAttemptedRef.current) return;
    resumeAttemptedRef.current = true;

    let cancelled = false;
    (async () => {
      try {
        const res = await customerFetcher<OpenPaymentResult>(
          "/api/customer/payments/open",
        );
        if (!cancelled && res.payment) {
          // The QR/deeplink are gone with the state that held them — that's
          // fine, the render below shows a confirming state instead of a QR
          // for a checkout with neither field set.
          setCheckout({
            tranId: res.payment.tranId,
            amount: res.payment.amount,
            credits: res.payment.credits,
          });
        }
      } catch {
        // No open payment to resume, or a transient failure looking for
        // one — either way the customer just sees the package list, same as
        // today.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, checkout]);

  // Poll only while the sheet is open on an active checkout. Tied to `open`
  // (not just unmount) because this component stays mounted between opens —
  // closing the sheet without a resolved payment must stop the interval
  // immediately, not just whenever the parent eventually unmounts it.
  useEffect(() => {
    if (!open || !checkout) return;
    const timer = setInterval(async () => {
      try {
        const res = await customerFetcher<PollResult>(
          `/api/customer/payments/${checkout.tranId}`,
        );
        if (res.status === "confirmed") {
          clearInterval(timer);
          toast.success(`${formatCurrency(res.credits)} in credits added`);
          setCheckout(null);
          setStillConfirming(false);
          onSettled();
          onClose();
        } else if (res.status === "failed") {
          // Unlike `expired`, `failed` is terminal for every purpose — see
          // claimableStatesFor in lib/core/payments.ts. Only here is it
          // correct to stop polling and invite a retry.
          clearInterval(timer);
          toast.error("That payment didn't go through. Try again?");
          setCheckout(null);
          setStillConfirming(false);
        } else if (res.status === "expired") {
          // `expired` stays claimable for a top-up: the customer paid, and
          // our 15-minute timer lapsing doesn't unmake that — a later poll
          // (this one) or push-back can still settle it. Telling the
          // customer it failed and inviting a second payment here would
          // defeat that guarantee at the UI boundary. Keep polling, just say
          // so more calmly.
          setStillConfirming(true);
        }
        // Any other status (pending) — and a dropped/errored request below —
        // is not a failed payment. Keep polling.
      } catch (e) {
        if (isDefinitivePollFailure(e)) {
          // The server answered — this was not a dropped request — with a
          // definitive error (e.g. a top-up row missing its creditsGranted
          // snapshot; PaymentError in settlePayment). Unlike a network
          // hiccup, or PayWay itself blipping (mapped to 503, not 500 — see
          // isDefinitivePollFailure and the route), retrying this same poll
          // will fail identically forever, so surface `e.message`
          // (customer-safe by construction for this branch specifically —
          // see PaymentError in lib/core/payments.ts) and stop, the same
          // distinction the push-back route makes for its own retries.
          clearInterval(timer);
          toast.error(e.message);
          setCheckout(null);
          setStillConfirming(false);
          return;
        }
        // A 503 (PayWay itself blipped — transient, not a verdict on this
        // payment), any other non-500 status, or a dropped poll (no response
        // at all, so no status to check) — none of these is a failed
        // payment. Keep polling.
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [open, checkout, onClose, onSettled]);

  if (!open) return null;

  async function startCheckout(pkg: CreditPackage) {
    haptic();
    setSubmittingId(pkg.id);
    try {
      const paymentOption = isMobileTelegram() ? "abapay_khqr_deeplink" : "abapay_khqr";
      const result = await customerPost<Checkout>("/api/customer/topup", {
        creditPackageId: pkg.id,
        paymentOption,
      });
      setCheckout(result);
      setStillConfirming(false);
      // On the phone build, ABA's own app is the primary flow — hand off
      // immediately rather than making the customer tap a second button.
      // The QR (if ABA also returned one) stays as a fallback below.
      if (paymentOption === "abapay_khqr_deeplink" && result.abapayDeeplink) {
        window.location.assign(result.abapayDeeplink);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not start the payment");
    } finally {
      setSubmittingId(null);
    }
  }

  // A checkout resumed from GET /api/customer/payments/open (C1) never
  // carries a QR or deeplink — those lived only in the component state that
  // was lost, not in the payment row. Render a confirming state instead of a
  // blank QR slot for it, rather than treating "no QR" as an error.
  const isResumed = checkout != null && !checkout.checkoutQrUrl && !checkout.abapayDeeplink;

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
              {checkout ? "Step 2 of 2" : "Step 1 of 2"}
            </p>
            <h2
              id="topup-sheet-heading"
              className="mt-1 inline-block -skew-x-3 text-[22px] leading-none uppercase text-[#16151F]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {checkout ? (
                isResumed ? (
                  <>
                    Confirming <span className="brand-gradient-text">payment</span>
                  </>
                ) : (
                  <>
                    Scan to <span className="brand-gradient-text">pay</span>
                  </>
                )
              ) : (
                <>
                  Top up <span className="brand-gradient-text">credits</span>
                </>
              )}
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
          {checkout ? (
            <div className="flex flex-col items-center gap-4">
              {checkout.checkoutQrUrl ? (
                // ABA's checkout QR is a remote image on their domain, not one
                // next.config.ts allows through next/image's optimizer.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={checkout.checkoutQrUrl}
                  alt="ABA KHQR code"
                  className="card-shadow h-56 w-56 rounded-2xl border border-[#E1DDD3] bg-white p-2"
                />
              ) : null}

              {checkout.abapayDeeplink ? (
                <button
                  onClick={() => {
                    haptic();
                    window.location.assign(checkout.abapayDeeplink!);
                  }}
                  className="brand-gradient-bg flex min-h-11 w-full items-center justify-center gap-2 rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white"
                >
                  <Smartphone className="h-4 w-4" />
                  Open ABA app to pay
                </button>
              ) : null}

              {/* Indeterminate poll indicator (globals.css's
                  `.animate-progress-slide` — "the poll's duration isn't known
                  ahead of time, so the bar travels rather than filling to a
                  percentage"), reused here for the same reason. */}
              <div className="h-[3px] w-full overflow-hidden rounded-full bg-[#EFF1FC]">
                <div className="brand-gradient-bg animate-progress-slide h-full w-1/4 rounded-full" />
              </div>

              <p className="text-center text-[13px] text-[#6B685F]">
                {stillConfirming ? (
                  <>
                    This is taking longer than usual — we&apos;re still
                    confirming with the bank. No need to do anything; this
                    screen updates by itself.
                  </>
                ) : isResumed ? (
                  <>
                    We&apos;re still confirming your payment with the bank.
                    This screen updates by itself once ABA confirms.
                  </>
                ) : (
                  <>
                    Pay {formatCurrency(checkout.amount)} with any
                    KHQR-enabled bank app. This screen updates by itself once
                    ABA confirms — no need to refresh.
                  </>
                )}
              </p>

              <p className="font-mono text-[11px] text-[#8A8598]">
                Ref: {checkout.tranId}
              </p>

              <button
                onClick={() => {
                  setCheckout(null);
                  setStillConfirming(false);
                }}
                className="min-h-11 w-full rounded-full border border-[#E1DDD3] bg-white text-[12.5px] font-bold uppercase tracking-wide text-[#16151F]"
              >
                Choose a different package
              </button>
            </div>
          ) : !data ? (
            <LoadingSpinner />
          ) : data.creditPackages.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-[#6B685F]">
              No top-up packages are available right now.
            </p>
          ) : (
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
          )}
        </div>
      </div>
    </div>
  );
}
