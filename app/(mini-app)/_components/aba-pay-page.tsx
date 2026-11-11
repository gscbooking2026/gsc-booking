"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { ScreenHeader } from "./screen-header";
import { BrandSpinner } from "./loading-spinner";
import { openAbaApp } from "./aba-checkout";
import { haptic } from "../_lib/telegram";
import { useI18n } from "../_i18n/provider";

/**
 * "Choose way to pay" (2026-11-10) — the phone checkout for a booking and a
 * top-up, after Pay. One row, ABA KHQR; tapping it opens the ABA app on this
 * payment (`openAbaApp`, from the tap itself — Telegram only lets a real tap
 * leave for another app). No amounts here (user decision): the summary the
 * customer just pressed Pay on already showed them.
 *
 * The page only shows the choice. Whoever renders it keeps polling the
 * payment underneath, so coming back from ABA after paying turns it into the
 * receipt / thank-you on its own, and its timeout closes it the same way.
 * Back ends the checkout — the same as closing ABA's popup on desktop.
 *
 * No waiting for the QR (user decision, 2026-11-11): the same tap also opens
 * ABA's QR page (checkout_qr_url, via `onShowQr`) at once, instead of
 * waiting 3 s to see whether the app opened. No ABA app, or "Cancel" on
 * iPhone's "Open link?", and the QR is already there; paid in the app, and
 * the customer comes back to ABA's popup (its success screen) over the
 * receipt. Closing the QR sheet comes back to this page, checkout still open.
 *
 * Back from the ABA app (2026-11-11): the Mini App only learns the payment
 * landed on its next poll, so the page used to sit there looking stuck. On
 * return it asks the poll to check at once (`onReturned`) and shows a
 * full-page "Confirming your payment…" until that check is in — the
 * receipt replaces it if paid; otherwise the page comes back as it was.
 *
 * A full page over everything (fixed, the Mini App's own background): on
 * /book it replaces the summary, on Home it covers the balance card.
 */
/** How long after the first check the one retry runs, and the most the
 *  loading may last whatever the network does. */
const RECHECK_AFTER_MS = 1_500;
const CONFIRM_MAX_MS = 8_000;
/** The row's spinner after a tap: covers ABA's sheet sliding in, and ignores
 *  a second tap meanwhile. */
const OPENING_MS = 1_500;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The checks behind "Confirming your payment…": one at once, and — the page
 * still up, so not paid yet — one more shortly after, in case ABA hadn't
 * recorded it at the very moment the customer came back. Never longer than
 * CONFIRM_MAX_MS; a failed check is the poll's business, not this page's.
 */
async function confirmAfterReturn(
  check: () => Promise<void>,
  stillShown: () => boolean,
): Promise<void> {
  const attempts = (async () => {
    await check().catch(() => {});
    if (!stillShown()) return;
    await sleep(RECHECK_AFTER_MS);
    if (!stillShown()) return;
    await check().catch(() => {});
  })();
  await Promise.race([attempts, sleep(CONFIRM_MAX_MS)]);
}

export function AbaPayPage({
  deeplink,
  onBack,
  onShowQr,
  onReturned,
}: {
  deeplink: string;
  onBack: () => void;
  /** Shows ABA's QR popup — on every tap, together with the app. */
  onShowQr: () => void;
  /** Back from the ABA app: check the payment now. Settles when the check
   *  is in (the page unmounts on its own if it was paid). */
  onReturned: () => Promise<void>;
}) {
  const { t } = useI18n();
  // The row's spinner (2026-11-10), for OPENING_MS after the tap.
  const [opening, setOpening] = useState(false);
  const openingTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (openingTimerRef.current !== null)
        window.clearTimeout(openingTimerRef.current);
    },
    [],
  );
  // Set on a tap that tried the app; then the Mini App going to the
  // background means ABA took the screen (leftForAppRef), and the next time
  // it is in front again the payment is checked under a full-page loading.
  // Only a real hide counts: `blur` also fires when focus moves into ABA's
  // QR iframe.
  const triedAppRef = useRef(false);
  const leftForAppRef = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const onReturnedRef = useRef(onReturned);
  useEffect(() => {
    onReturnedRef.current = onReturned;
  }, [onReturned]);

  useEffect(() => {
    let mounted = true;
    const left = () => {
      if (triedAppRef.current) leftForAppRef.current = true;
    };
    const back = () => {
      if (document.hidden) {
        left();
        return;
      }
      if (!leftForAppRef.current) return;
      leftForAppRef.current = false;
      setConfirming(true);
      void confirmAfterReturn(
        () => onReturnedRef.current(),
        () => mounted,
      ).finally(() => {
        // Paid: the page is gone by now. Not paid (or not yet): the page
        // again — the poll keeps checking underneath.
        if (mounted) setConfirming(false);
      });
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pagehide", left);
    window.addEventListener("focus", back);
    return () => {
      mounted = false;
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pagehide", left);
      window.removeEventListener("focus", back);
    };
  }, []);

  function payWithAbaApp() {
    if (opening) return;
    haptic();
    setOpening(true);
    openingTimerRef.current = window.setTimeout(() => {
      openingTimerRef.current = null;
      setOpening(false);
    }, OPENING_MS);
    // The app first — window.open has to run inside the tap itself.
    try {
      triedAppRef.current = openAbaApp(deeplink);
    } catch {
      // window.open refused outright — the QR below is the way to pay.
    }
    onShowQr();
  }

  // Opens at the top, whatever was scrolled underneath.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);

  if (confirming) {
    return (
      <div
        role="status"
        className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-[#F1EFEA] px-8 text-center"
      >
        <BrandSpinner />
        <p className="text-[14px] font-bold leading-snug km:leading-normal text-[#16151F]">
          {t("payment.confirming")}
        </p>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-40 overflow-y-auto bg-[#F1EFEA]">
      <div className="mx-auto w-full max-w-[500px]">
        <ScreenHeader onBack={onBack} step={t("payment.title")} />

        <section className="px-5 pt-2">
          <h2 className="mb-2.5 text-[16px] font-bold text-[#16151F]">
            {t("payment.chooseWay")}
          </h2>
          <button
            onClick={payWithAbaApp}
            aria-busy={opening}
            className="card-shadow flex w-full items-center gap-3 rounded-2xl border border-[#E1DDD3] bg-white p-3.5 text-left transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none"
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
            {opening ? (
              // The Mini App's spinner ring (loading-spinner.tsx), row-sized.
              <span
                aria-hidden
                className="brand-spinner-ring h-5 w-5 shrink-0 animate-spin rounded-full [mask:radial-gradient(farthest-side,transparent_calc(100%-2.5px),#000_calc(100%-2.5px))]"
              />
            ) : (
              <ChevronRight
                className="h-5 w-5 shrink-0 text-[#8A8598]"
                aria-hidden
              />
            )}
          </button>
        </section>
      </div>
    </div>
  );
}
