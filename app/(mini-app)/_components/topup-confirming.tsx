"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { Check } from "lucide-react";
import { customerFetcher, customerPost } from "../_lib/api";
import { hapticSuccess } from "../_lib/telegram";
import {
  hasExhaustedExpiredGrace,
  isDefinitivePollFailure,
} from "../_lib/payment-poll";
import { shouldAttemptResume, type TopUpCheckout } from "../_lib/resume-topup";
import type { AbaPopupCheckout } from "./aba-popup-checkout";
import { AbaPayPage } from "./aba-pay-page";
import { formatCurrency } from "@/lib/format";
import { HeadingText } from "../_i18n/heading-text";
import { useI18n } from "../_i18n/provider";
import { translateNow } from "../_i18n/store";
import type { TextKey } from "../_i18n/types";

export type { TopUpCheckout };

/** Why the wait ended without credits — picks the failure sheet's one line. */
type TopUpFailure = { kind: "failed" | "expired" | "error" };

/** What the thank-you sheet shows once the credits land (2026-10-06). */
type TopUpSuccess = { credits: number | null; amount: number; tranId: string };

type PollResult = {
  status: string;
  credits: number | null;
};

type OpenPaymentResult = {
  payment: {
    tranId: string;
    amount: number;
    credits: number | null;
    expiresAt: string | null;
  } | null;
};

/** How often the Mini App asks whether the payment landed. The webhook
 *  (app/api/payments/aba/callback) is the primary path; this is the one that
 *  works when the customer is still looking at the screen, and the only one
 *  that works in local development where PayWay cannot reach localhost.
 *
 *  60s (2026-09-29, was 3s): a settled top-up can take up to a minute to show
 *  here. Its own pace, not payment-poll.ts's shared POLL_INTERVAL_MS — the
 *  booking screens poll every 3 seconds. Kept ≤ EXPIRED_GRACE_MS so the
 *  expired grace window still ends one poll after it starts. */
const POLL_INTERVAL_MS = 1000;

/**
 * The state a top-up sits in between leaving for ABA's checkout and the money
 * landing.
 *
 * Shows nothing while it waits (2026-11-03, was a blurred full-screen
 * "Confirming payment" overlay): ABA's popup is all the customer sees, over
 * Home as it is. What stays is the work behind it — polling the payment,
 * ending the checkout when the customer closes the popup, closing the popup
 * once the payment settles — and the two sheets it ends on: "Thank you" or
 * "Top-up failed".
 *
 * The wait is rebuilt from the server, not only from the parent's state: the
 * Mini App can be reloaded from scratch mid-payment, and the resume lookup
 * below picks the open top-up up again. Which is why `checkout` is a prop and
 * the resume lookup is not optional garnish: the parent's state is the fast
 * path, the server is the one that survives.
 */
export function TopUpConfirming({
  checkout,
  onDismiss,
  onSettled,
  onRetry,
  abaPopup,
}: {
  checkout: TopUpCheckout | null;
  onDismiss: () => void;
  onSettled: () => void;
  /** "Try again" on the failure sheet — reopens the top-up sheet. */
  onRetry: () => void;
  /** Owned by BalanceCard; the same popup TopUpSheet opened. */
  abaPopup: AbaPopupCheckout;
}) {
  // Adopted from GET /api/customer/payments/open when the prop is empty —
  // held separately so a resumed payment is never mistaken for one this
  // session started, and so dismissing it cannot be undone by the lookup
  // firing a second time.
  const [resumed, setResumed] = useState<TopUpCheckout | null>(null);
  // The one piece of "already happened" this card keeps. It is what lets the
  // resume effect below be freely re-runnable without resurrecting a card the
  // customer just closed — see shouldAttemptResume for why re-runnable is the
  // requirement and a one-shot latch was the bug.
  const [dismissed, setDismissed] = useState(false);
  // Set when the wait ends without credits (2026-09-29): the loading screen
  // gives way to a bottom sheet saying so, instead of a toast.
  const [failure, setFailure] = useState<TopUpFailure | null>(null);
  // Set when the credits land (2026-10-06): a thank-you sheet, not a toast.
  const [success, setSuccess] = useState<TopUpSuccess | null>(null);

  const active = checkout ?? resumed;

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
            expiresAtMs: res.payment.expiresAt
              ? new Date(res.payment.expiresAt).getTime()
              : null,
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

  // The poll's own check, run on demand — see the end of the poll effect.
  const checkNowRef = useRef<(() => Promise<void>) | null>(null);

  // Poll only while there is something to poll for.
  useEffect(() => {
    if (!active) return;
    const tranId = active.tranId;
    // When a poll first read `expired` — scoped to this effect so a new
    // top-up starts the window over. See the `expired` branch below.
    let expiredAt: number | null = null;
    // Set once this screen has closed, so the expiry timer and a poll landing
    // together can't close (and toast) twice.
    let done = false;
    const check = async () => {
      if (done) return;
      try {
        const res = await customerFetcher<PollResult>(
          `/api/customer/payments/${tranId}`,
        );
        if (done) return;
        if (res.status === "confirmed") {
          done = true;
          clearInterval(timer);
          setSuccess({ credits: res.credits, amount: active.amount, tranId });
          setResumed(null);
          onSettled();
          onDismiss();
        } else if (res.status === "failed") {
          // Unlike `expired`, `failed` is terminal for every purpose — see
          // claimableStatesFor in lib/core/payments.ts. Only here is it
          // correct to stop polling and invite a retry.
          done = true;
          clearInterval(timer);
          setFailure({ kind: "failed" });
          setResumed(null);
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
            done = true;
            clearInterval(timer);
            setFailure({ kind: "expired" });
            setResumed(null);
            // Keep this mount's resume lookup from adopting it again.
            setDismissed(true);
            onDismiss();
            return;
          }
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
          done = true;
          clearInterval(timer);
          setFailure({ kind: "error" });
          setResumed(null);
          onDismiss();
          return;
        }
        // A 503 (PayWay itself blipped — transient, not a verdict on this
        // payment), any other non-500 status, or a dropped poll (no response
        // at all, so no status to check) — none of these is a failed
        // payment. Keep polling.
      }
    };
    const timer = setInterval(check, POLL_INTERVAL_MS);

    // Close exactly when the QR lapses (2026-09-29) rather than a poll or
    // two later: one last check so a payment made in the final seconds still
    // shows as added, then close. Money that lands after this still settles
    // server-side (push-back or the next visit) — only the wait ends here.
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    if (active.expiresAtMs != null) {
      expiryTimer = setTimeout(
        async () => {
          await check();
          if (done) return;
          done = true;
          clearInterval(timer);
          setFailure({ kind: "expired" });
          setResumed(null);
          // Keep this mount's resume lookup from adopting it again.
          setDismissed(true);
          onDismiss();
        },
        Math.max(0, active.expiresAtMs - Date.now()),
      );
    }
    // Back from the ABA app (2026-11-11): "Choose way to pay" asks for a
    // check at once — iOS pauses timers while ABA is in front — and shows
    // its loading until it lands.
    checkNowRef.current = check;
    return () => {
      done = true;
      clearInterval(timer);
      clearTimeout(expiryTimer);
      if (checkNowRef.current === check) checkNowRef.current = null;
    };
  }, [active, onDismiss, onSettled]);

  // Leaving the top-up (2026-10-06): the customer closing ABA's popup means
  // they aren't paying this QR, so the checkout ends — the wait stops, and no
  // later visit brings it back. The server asks ABA first: paid after all,
  // and the wait goes on for the next poll to show the credits. If the
  // request fails the wait still ends; money that lands later is still
  // credited server-side.
  const [leaving, setLeaving] = useState(false);
  const leave = useCallback(async () => {
    if (!active || leaving) return;
    setLeaving(true);
    try {
      const res = await customerPost<{ outcome: "paid" | "released" | "unchanged" }>(
        `/api/customer/payments/${active.tranId}/abandon`,
      );
      if (res.outcome === "paid") return;
    } catch {
      // Ended locally anyway — see above.
    } finally {
      setLeaving(false);
    }
    toast(translateNow("topup.cancelled"));
    setResumed(null);
    // Keep this mount's resume lookup from adopting it again.
    setDismissed(true);
    onDismiss();
  }, [active, leaving, onDismiss]);

  // Not on a phone's "Choose way to pay" page (2026-11-10): there the sheet
  // is only the QR fallback, so closing it goes back to that page with the
  // top-up still open — its back arrow or the expiry ends it.
  const onPopupClosed = abaPopup.onClosed;
  useEffect(
    () =>
      onPopupClosed((tranId) => {
        if (tranId !== active?.tranId) return;
        if (active.deeplink) return;
        leave();
      }),
    [onPopupClosed, active, leave],
  );

  // ABA's popup shows the QR for `active`. Failed or dismissed, it clears —
  // and the QR is stale. A no-op when the popup was never opened.
  //
  // Except paid (2026-11-11): ABA's own success screen stays up until the
  // customer leaves it (its button closes it quietly — useAbaPopupCheckout);
  // the thank-you sheet waits underneath. Closing that sheet closes it too.
  const closeAbaPopup = abaPopup.close;
  useEffect(() => {
    if (!active && !success) closeAbaPopup();
  }, [active, success, closeAbaPopup]);

  // Stable, so the sheet's focus/Escape effect doesn't re-run every render.
  const closeFailure = useCallback(() => setFailure(null), []);
  const closeSuccess = useCallback(() => setSuccess(null), []);

  if (success) {
    return <TopUpSuccessSheet success={success} onClose={closeSuccess} />;
  }
  if (failure) {
    return (
      <TopUpFailedSheet
        failure={failure}
        onClose={closeFailure}
        onRetry={() => {
          setFailure(null);
          onRetry();
        }}
      />
    );
  }
  // Phones (2026-11-10): "Choose way to pay" while it waits — its row opens
  // the ABA app, its back ends the top-up like closing ABA's popup does.
  if (active?.deeplink) {
    return (
      <AbaPayPage
        deeplink={active.deeplink}
        onBack={leave}
        // With the app, on the same tap (2026-11-11): ABA's sheet with the QR.
        onShowQr={() => abaPopup.open(active.tranId)}
        // Back from ABA: check now; the page shows its loading meanwhile.
        onReturned={() => checkNowRef.current?.() ?? Promise.resolve()}
      />
    );
  }
  // Otherwise nothing on screen while it waits (2026-11-03): ABA's popup is
  // the whole checkout, over Home as it is.
  return null;
}

// One short line each — kept deliberately plain (2026-09-29).
const FAILURE_COPY: Record<TopUpFailure["kind"], TextKey> = {
  failed: "topup.failed",
  expired: "topup.expired",
  error: "topup.error",
};

/** The end of a top-up that didn't add credits (2026-09-29) — a bottom sheet
 *  styled like TopUpSheet, the Mini App's one overlay pattern. */
function TopUpFailedSheet({
  failure,
  onClose,
  onRetry,
}: {
  failure: TopUpFailure;
  onClose: () => void;
  onRetry: () => void;
}) {
  const { t, heading } = useI18n();
  const retryButtonRef = useRef<HTMLButtonElement>(null);

  // Focus the main action on open; Escape closes, like TopUpSheet.
  useEffect(() => {
    retryButtonRef.current?.focus();
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="topup-failed-heading"
        aria-describedby="topup-failed-copy"
        className="card-shadow-lg w-full max-w-[430px] rounded-t-3xl border-t border-[#E1DDD3] bg-white px-5 pt-2.5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto h-1 w-10 rounded-full bg-[#E1DDD3]" />
        <h2
          id="topup-failed-heading"
          className="font-headline mt-4 inline-block -skew-x-3 text-[22px] leading-none uppercase text-[#16151F]"
        >
          <HeadingText
            heading={heading("topup.failedHeading")}
            accentClassName="text-danger-text"
          />
        </h2>
        <p id="topup-failed-copy" className="mt-3 text-[14px] km:leading-normal text-[#16151F]">
          {t(FAILURE_COPY[failure.kind])}
        </p>
        <button
          ref={retryButtonRef}
          onClick={onRetry}
          className="brand-gradient-bg mt-5 min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide km:leading-normal text-white"
        >
          {t("common.tryAgain")}
        </button>
        <button
          onClick={onClose}
          className="mt-2 min-h-11 w-full rounded-full border border-[#E1DDD3] bg-white text-[12.5px] font-bold uppercase tracking-wide km:leading-normal text-[#16151F]"
        >
          {t("common.close")}
        </button>
      </div>
    </div>
  );
}

/** Counts from 0 up to `target` once, easing out — or lands on it at once
 *  when the customer prefers reduced motion. */
function useCountUp(target: number, durationMs = 900): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      const id = requestAnimationFrame(() => setValue(target));
      return () => cancelAnimationFrame(id);
    }
    const start = performance.now();
    let id = 0;
    const tick = (now: number) => {
      const t = Math.min((now - start) / durationMs, 1);
      setValue(target * (1 - Math.pow(1 - t, 3)));
      if (t < 1) id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [target, durationMs]);
  return value;
}

/** Where the few confetti dots start and how late each one falls. */
const CONFETTI = [
  { left: "12%", delay: 0, color: "#1E3FBF" },
  { left: "24%", delay: 180, color: "#F5B800" },
  { left: "38%", delay: 60, color: "#7B5CF5" },
  { left: "62%", delay: 240, color: "#2E6B4F" },
  { left: "76%", delay: 120, color: "#F5B800" },
  { left: "88%", delay: 300, color: "#1E3FBF" },
];

/**
 * The thank-you after a top-up lands (2026-10-06) — the same bottom sheet as
 * "Top-up failed", so the two outcomes read as one pair. The check pops in
 * with a single ring pulse, a few confetti dots fall, the credits count up,
 * and Telegram buzzes once. The balance comes from /api/customer/me, which
 * BalanceCard's `onSettled` has just revalidated.
 */
function TopUpSuccessSheet({
  success,
  onClose,
}: {
  success: TopUpSuccess;
  onClose: () => void;
}) {
  const { t, heading, rich } = useI18n();
  const doneButtonRef = useRef<HTMLButtonElement>(null);
  const shownCredits = useCountUp(success.credits ?? success.amount);
  const { data: me } = useSWR<{ customer: { creditBalance: number } }>(
    "/api/customer/me",
    customerFetcher,
  );

  useEffect(() => {
    hapticSuccess();
    doneButtonRef.current?.focus();
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="topup-success-heading"
        aria-describedby="topup-success-copy"
        className="card-shadow-lg relative w-full max-w-[430px] overflow-hidden rounded-t-3xl border-t border-[#E1DDD3] bg-white px-5 pt-2.5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-center animate-in slide-in-from-bottom duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto h-1 w-10 rounded-full bg-[#E1DDD3]" />

        {/* Decorative only — hidden from screen readers. */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-3 h-28">
          {CONFETTI.map((c) => (
            <span
              key={c.left}
              className="animate-confetti absolute top-0 h-2 w-1.5 rounded-[2px]"
              style={{
                left: c.left,
                backgroundColor: c.color,
                animationDelay: `${c.delay}ms`,
              }}
            />
          ))}
        </div>

        <div className="relative mx-auto mt-5 flex h-16 w-16 items-center justify-center">
          <span
            aria-hidden
            className="animate-success-ring absolute inset-0 rounded-full bg-[#2E6B4F]"
          />
          <span className="animate-success-pop relative flex h-16 w-16 items-center justify-center rounded-full bg-[#2E6B4F] shadow-[0_8px_20px_rgba(46,107,79,0.35)]">
            <Check className="h-8 w-8 text-white" strokeWidth={3} aria-hidden />
          </span>
        </div>

        <h2
          id="topup-success-heading"
          className="font-headline mt-4 inline-block -skew-x-3 text-[24px] leading-none uppercase text-[#16151F]"
        >
          <HeadingText heading={heading("topup.successHeading")} />
        </h2>
        <p id="topup-success-copy" className="mt-2 text-[14px] km:leading-normal text-[#16151F]">
          {rich("topup.added", {
            amount: (
              <span className="font-bold tabular-nums">
                +{formatCurrency(shownCredits)}
              </span>
            ),
          })}
        </p>

        <div className="mt-4 space-y-1.5 rounded-2xl bg-[#F5F6F8] px-4 py-3 text-left text-[13px]">
          <div className="flex items-center justify-between">
            <span className="text-[#6B685F]">{t("topup.paid")}</span>
            <span className="tabular-nums text-[#16151F]">
              {formatCurrency(success.amount)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#6B685F]">{t("topup.newBalance")}</span>
            <span className="font-bold tabular-nums text-[#16151F]">
              {me ? formatCurrency(me.customer.creditBalance) : "…"}
            </span>
          </div>
        </div>
        <p className="mt-2 font-mono text-[11px] text-[#8A8598] km:[font-family:inherit]">
          {rich("topup.ref", {
            tranId: <span className="font-mono">{success.tranId}</span>,
          })}
        </p>

        <button
          ref={doneButtonRef}
          onClick={onClose}
          className="brand-gradient-bg mt-4 min-h-11 w-full rounded-full text-[12.5px] font-bold uppercase tracking-wide km:leading-normal text-white"
        >
          {t("common.done")}
        </button>
      </div>
    </div>
  );
}
