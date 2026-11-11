"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { ScreenHeader } from "./screen-header";
import { BrandSpinner } from "./loading-spinner";
import { openAbaApp, watchAppOpen } from "./aba-checkout";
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
 * ABA app not opening (not installed, link refused — user, 2026-11-10): if
 * the Mini App is still in front a few seconds after the tap
 * (`watchAppOpen`), `onAppNotOpened` shows ABA's QR page (checkout_qr_url)
 * instead.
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
  onAppNotOpened,
  onReturned,
}: {
  deeplink: string;
  onBack: () => void;
  /** The ABA app didn't take over after the tap — show the QR instead. */
  onAppNotOpened: () => void;
  /** Back from the ABA app: check the payment now. Settles when the check
   *  is in (the page unmounts on its own if it was paid). */
  onReturned: () => Promise<void>;
}) {
  const { t } = useI18n();
  // The running "did ABA open?" check — one at a time, stopped on unmount
  // (paid, timed out, back) so it can never fire on a page that's gone.
  const stopWatchRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopWatchRef.current?.(), []);
  // The row's spinner (2026-11-10): from the tap until ABA takes the screen
  // or the QR fallback opens. Further taps are ignored meanwhile.
  const [opening, setOpening] = useState(false);
  // Set when ABA took the screen; the next time the Mini App is in front
  // again, the payment is checked under a full-page loading.
  const leftForAppRef = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const onReturnedRef = useRef(onReturned);
  useEffect(() => {
    onReturnedRef.current = onReturned;
  }, [onReturned]);

  useEffect(() => {
    let mounted = true;
    const back = () => {
      if (document.hidden || !leftForAppRef.current) return;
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
    window.addEventListener("focus", back);
    return () => {
      mounted = false;
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, []);

  function payWithAbaApp() {
    if (opening) return;
    haptic();
    setOpening(true);
    stopWatchRef.current?.();
    let opened = false;
    try {
      opened = openAbaApp(deeplink);
    } catch {
      // window.open refused outright — same as the app not opening.
    }
    if (!opened) {
      stopWatchRef.current = null;
      setOpening(false);
      onAppNotOpened();
      return;
    }
    stopWatchRef.current = watchAppOpen({
      doc: document,
      win: window,
      onOpened: () => {
        stopWatchRef.current = null;
        setOpening(false);
        leftForAppRef.current = true;
      },
      onNotOpened: () => {
        stopWatchRef.current = null;
        setOpening(false);
        onAppNotOpened();
      },
    });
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
