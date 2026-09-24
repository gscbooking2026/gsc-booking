"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { X } from "lucide-react";
import { customerFetcher } from "../_lib/api";
import {
  hasExhaustedExpiredGrace,
  isDefinitivePollFailure,
} from "../_lib/payment-poll";
import { shouldAttemptResume, type TopUpCheckout } from "../_lib/resume-topup";
import type { AbaPopupCheckout } from "./aba-popup-checkout";
import { formatCurrency } from "@/lib/format";

export type { TopUpCheckout };

type PollResult = {
  status: string;
  credits: number | null;
};

type OpenPaymentResult = {
  payment: { tranId: string; amount: number; credits: number | null } | null;
};

/** How often the Mini App asks whether the payment landed. The webhook
 *  (app/api/payments/aba/callback) is the primary path; this is the one that
 *  works when the customer is still looking at the screen, and the only one
 *  that works in local development where PayWay cannot reach localhost. */
const POLL_INTERVAL_MS = 3000;

/**
 * The state a top-up sits in between leaving for ABA's checkout and the money
 * landing.
 *
 * A card on the page rather than the overlay this replaced, and that is the
 * whole point of it: the top-up now always leaves the Mini App for ABA's own
 * checkout (see TopUpSheet.startCheckout), so the customer comes back to
 * whatever this screen looks like after a round trip through a browser — and
 * possibly after Telegram has reloaded the Mini App from scratch. An overlay
 * would have been dismissed by that trip; a card the screen renders from
 * server truth is not.
 *
 * Which is why `checkout` is a prop and the resume lookup below is not
 * optional garnish: the parent's state is the fast path, the server is the
 * one that survives.
 */
export function TopUpConfirming({
  checkout,
  onDismiss,
  onSettled,
  abaPopup,
}: {
  checkout: TopUpCheckout | null;
  onDismiss: () => void;
  onSettled: () => void;
  /** Owned by BalanceCard; the same popup TopUpSheet opened. */
  abaPopup: AbaPopupCheckout;
}) {
  // Adopted from GET /api/customer/payments/open when the prop is empty —
  // held separately so a resumed payment is never mistaken for one this
  // session started, and so dismissing it cannot be undone by the lookup
  // firing a second time.
  const [resumed, setResumed] = useState<TopUpCheckout | null>(null);
  // Set when a poll reads `expired` back — claimable for a top-up (the
  // customer's money already left their account inside PayWay's lifetime;
  // see claimableStatesFor in lib/core/payments.ts), so this is a reason to
  // keep polling more calmly, never a reason to stop.
  const [stillConfirming, setStillConfirming] = useState(false);
  // The one piece of "already happened" this card keeps. It is what lets the
  // resume effect below be freely re-runnable without resurrecting a card the
  // customer just closed — see shouldAttemptResume for why re-runnable is the
  // requirement and a one-shot latch was the bug.
  const [dismissed, setDismissed] = useState(false);

  const active = checkout ?? resumed;
  const isResumed = checkout == null && resumed != null;

  // Resume-on-mount: the server, not React state, is the source of truth for
  // "do I have an unsettled top-up?" The checkout hands off to ABA via
  // Telegram's `openLink`, which navigates out of the Mini App entirely —
  // when the customer returns, this component may well have remounted clean
  // and the tranId (never persisted anywhere on the client) is gone. Without
  // this, nothing would ever poll that payment again: the push-back
  // webhook's hash order is still unverified against real ABA traffic
  // (docs/RUNNING.md), so it cannot be assumed to be the sole remaining path.
  // Re-runnable on purpose, and gated on state rather than on a "have I
  // tried?" flag: React 19's StrictMode remounts this component on mount, so
  // the first run's cleanup cancels its own fetch and only a second, real
  // attempt can land the result. A latch here meant the open payment was
  // fetched, found and discarded, and this card never appeared at all.
  useEffect(() => {
    if (!shouldAttemptResume({ checkout, resumed, dismissed })) return;

    let cancelled = false;
    (async () => {
      try {
        const res = await customerFetcher<OpenPaymentResult>(
          "/api/customer/payments/open",
        );
        if (!cancelled && res.payment) {
          setResumed({
            tranId: res.payment.tranId,
            amount: res.payment.amount,
            credits: res.payment.credits,
          });
        }
      } catch {
        // No open payment to resume, or a transient failure looking for
        // one — either way the customer just sees their balance, same as
        // before they ever tapped Top up.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [checkout, resumed, dismissed]);

  // Poll only while there is something to poll for.
  useEffect(() => {
    if (!active) return;
    const tranId = active.tranId;
    // When a poll first read `expired` — scoped to this effect so a new
    // top-up starts the window over. See the `expired` branch below.
    let expiredAt: number | null = null;
    const timer = setInterval(async () => {
      try {
        const res = await customerFetcher<PollResult>(
          `/api/customer/payments/${tranId}`,
        );
        if (res.status === "confirmed") {
          clearInterval(timer);
          toast.success(`${formatCurrency(res.credits)} in credits added`);
          setResumed(null);
          setStillConfirming(false);
          onSettled();
          onDismiss();
        } else if (res.status === "failed") {
          // Unlike `expired`, `failed` is terminal for every purpose — see
          // claimableStatesFor in lib/core/payments.ts. Only here is it
          // correct to stop polling and invite a retry.
          clearInterval(timer);
          toast.error("That payment didn't go through. Try again?");
          setResumed(null);
          setStillConfirming(false);
          onDismiss();
        } else if (res.status === "expired") {
          // `expired` stays claimable for a top-up: the customer may have
          // paid at the last second, and our expiry timer lapsing doesn't
          // unmake that — a later poll or the push-back can still settle it.
          // So never "failed", and never an invitation to pay twice.
          //
          // But bounded, like the booking screen: one grace window
          // (EXPIRED_GRACE_MS) to catch a payment landing just after the
          // cutoff, then stop. Unbounded, an unpaid top-up that merely
          // expired spun here forever (on-device, 2026-09-24). A payment
          // that did go through still settles server-side and shows up in
          // the balance.
          expiredAt ??= Date.now();
          if (hasExhaustedExpiredGrace(expiredAt, Date.now())) {
            clearInterval(timer);
            toast(
              "We couldn't confirm this top-up with ABA. If you were charged, your credits will be added automatically.",
            );
            setResumed(null);
            setStillConfirming(false);
            // Keep this mount's resume lookup from adopting it again.
            setDismissed(true);
            onDismiss();
            return;
          }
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
          // see PaymentError in lib/core/payments.ts) and stop.
          clearInterval(timer);
          toast.error(e.message);
          setResumed(null);
          setStillConfirming(false);
          onDismiss();
          return;
        }
        // A 503 (PayWay itself blipped — transient, not a verdict on this
        // payment), any other non-500 status, or a dropped poll (no response
        // at all, so no status to check) — none of these is a failed
        // payment. Keep polling.
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [active, onDismiss, onSettled]);

  // ABA's popup shows the QR for `active`. Settled, failed, or dismissed, it
  // clears — and the QR is stale. A no-op when the popup was never opened.
  const closeAbaPopup = abaPopup.close;
  useEffect(() => {
    if (!active) closeAbaPopup();
  }, [active, closeAbaPopup]);

  function dismiss() {
    setResumed(null);
    setStillConfirming(false);
    setDismissed(true);
    onDismiss();
  }

  if (!active) return null;

  return (
    <section
      aria-live="polite"
      className="card-shadow mx-5 mt-3 rounded-2xl border border-[#E1DDD3] bg-white p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#8A8598]">
            ABA PayWay
          </p>
          <h2
            className="mt-1 inline-block -skew-x-3 text-[18px] leading-none uppercase text-[#16151F]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Confirming <span className="brand-gradient-text">payment</span>
          </h2>
        </div>
        <button
          onClick={dismiss}
          aria-label="Dismiss"
          className="card-shadow flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#E1DDD3] bg-white"
        >
          <X className="h-3.5 w-3.5 text-[#16151F]" />
        </button>
      </div>

      {/* Indeterminate poll indicator (globals.css's
          `.animate-progress-slide` — "the poll's duration isn't known ahead
          of time, so the bar travels rather than filling to a percentage"). */}
      <div className="mt-3.5 h-[3px] w-full overflow-hidden rounded-full bg-[#EFF1FC]">
        <div className="brand-gradient-bg animate-progress-slide h-full w-1/4 rounded-full" />
      </div>

      {/* Written to read correctly whether or not the checkout opened by
       *  itself: the automatic `openLink` in TopUpSheet.startCheckout is
       *  attempted, never relied on. */}
      <p className="mt-3 text-[13px] text-[#6B685F]">
        {stillConfirming ? (
          <>
            This is taking longer than usual — we&apos;re still confirming with
            the bank. No need to do anything; this updates by itself.
          </>
        ) : isResumed ? (
          <>
            We&apos;re still confirming your payment with the bank. This updates
            by itself once ABA confirms.
          </>
        ) : abaPopup.inApp && !abaPopup.phone ? (
          <>
            Scan the QR code to pay {formatCurrency(active.amount)} with ABA
            Mobile or any KHQR banking app — this updates by itself once ABA
            confirms.
          </>
        ) : (
          <>
            Finish paying {formatCurrency(active.amount)} in the ABA checkout,
            then come back here — this updates by itself once ABA confirms.
          </>
        )}
      </p>

      <p className="mt-3 text-center font-mono text-[11px] text-[#8A8598]">
        Ref: {active.tranId}
      </p>
    </section>
  );
}
