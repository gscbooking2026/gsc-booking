"use client";

import { useEffect, useRef, useState } from "react";
import { BrandSpinner } from "./loading-spinner";
import { openAbaApp } from "./aba-checkout";
import { useI18n } from "../_i18n/provider";

/**
 * Phone ABA hand-off, after Pay (booking and top-up). The "Choose way to pay"
 * page it used to show is gone (client, 2026-11-12: the method was already
 * picked on the summary) — on mount it tries the ABA app (`openAbaApp`) and
 * opens ABA's QR sheet (checkout_qr_url, via `onShowQr`) at once. The app
 * open runs after Pay's server call, not inside a tap — fine on Android.
 * iPhone drops that, so there Pay asks synchronously and opens the app from
 * its own tap (`appOpened`, 2026-11-12); this then only shows the QR sheet.
 *
 * Whoever renders it keeps polling the payment underneath, so coming back
 * from ABA after paying turns into the receipt / thank-you on its own.
 * Closing the QR sheet ends the checkout, as on desktop.
 *
 * Back from the ABA app (2026-11-11): the Mini App only learns the payment
 * landed on its next poll. On return it asks the poll to check at once
 * (`onReturned`) and shows a full-page "Confirming your payment…" until
 * that check is in.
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

export function AbaHandoff({
  deeplink,
  appOpened = false,
  onShowQr,
  onReturned,
}: {
  deeplink: string;
  /** iPhone: Pay already opened the ABA app from its tap — don't again. */
  appOpened?: boolean;
  /** Shows ABA's QR popup, together with the app. */
  onShowQr: () => void;
  /** Back from the ABA app: check the payment now. Settles when the check
   *  is in (the page unmounts on its own if it was paid). */
  onReturned: () => Promise<void>;
}) {
  const { t } = useI18n();
  // Set once the app was tried; then the Mini App going to the
  // background means ABA took the screen (leftForAppRef), and the next time
  // it is in front again the payment is checked under a full-page loading.
  // Only a real hide counts: `blur` also fires when focus moves into ABA's
  // QR iframe.
  const triedAppRef = useRef(appOpened);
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

  // Once per checkout (a ref, so Strict Mode's double effect doesn't open
  // ABA twice): the app first, then the QR sheet.
  const startedRef = useRef(false);
  const onShowQrRef = useRef(onShowQr);
  useEffect(() => {
    onShowQrRef.current = onShowQr;
  }, [onShowQr]);
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    if (!appOpened) {
      try {
        triedAppRef.current = openAbaApp(deeplink);
      } catch {
        // window.open refused outright — the QR below is the way to pay.
      }
    }
    onShowQrRef.current();
  }, [deeplink, appOpened]);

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

  return null;
}
