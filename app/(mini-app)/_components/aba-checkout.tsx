"use client";

import { Smartphone } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import { haptic, openExternal } from "../_lib/telegram";

/**
 * The two things ABA hands back for a KHQR checkout, rendered the one way
 * that actually works inside Telegram's WebView. Shared by the booking
 * screen and the top-up sheet because both got the same two things wrong.
 */

/**
 * The one payment option the Mini App asks PayWay for.
 *
 * Not branched on platform any more. `abapay_khqr` — what the non-mobile
 * branch used to send — answers the purchase endpoint with an HTML checkout
 * page rather than JSON, which `postForm` in lib/payments/payway.ts can only
 * treat as a gateway error, so desktop Telegram checkouts failed outright.
 * `abapay_khqr_deeplink` returns `qr_string`, `checkout_qr_url` AND
 * `abapay_deeplink` on every platform, so one option serves both: phones tap
 * through to the ABA app, everything else scans the QR drawn from the same
 * response.
 */
export const ABA_PAYMENT_OPTION = "abapay_khqr_deeplink" as const;

/**
 * The KHQR, drawn here from ABA's `qr_string`.
 *
 * NOT from `checkout_qr_url`: that field is a `text/html` PayWay checkout
 * *page*, not an image (verified against the sandbox — it answers
 * `content-type: text/html` and a `<!DOCTYPE html>` body), so the `<img>`
 * this replaced could never render anything. The real PNG ABA hosts is
 * reachable only through a `download_qr` field buried in the base64 blob of
 * that page's own URL, and it expires in 180s.
 *
 * `qr_string` is the raw EMV KHQR payload — the thing the QR is *of* — so
 * drawing it locally is both the correct source and the one that works on
 * every platform rather than only where ABA happens to host an image.
 */
export function KhqrCode({ qrString }: { qrString: string }) {
  return (
    <div className="card-shadow rounded-2xl border border-[#E1DDD3] bg-white p-3">
      <QRCodeSVG
        value={qrString}
        size={200}
        level="M"
        marginSize={0}
        bgColor="#FFFFFF"
        fgColor="#16151F"
        aria-label="ABA KHQR code"
      />
    </div>
  );
}

/**
 * The https URL that leads out of the Mini App to ABA's checkout.
 *
 * `origin` is a parameter rather than something read off `window` in here so
 * this stays a pure function the test suite can pin (this repo's vitest runs
 * a "node" environment with no jsdom). Both of its properties are
 * load-bearing and neither is obvious from the string: `openLink` rejects a
 * relative URL, and `tranId` is interpolated into a query string.
 */
export function checkoutBridgeUrl(origin: string, tranId: string): string {
  return `${origin}/pay/open?tranId=${encodeURIComponent(tranId)}`;
}

/**
 * The hand-off to ABA's checkout page.
 *
 * Three links in a chain, each one because the shorter version does not work:
 *
 *  1. It opens `/pay/open?tranId=…`, an https page of ours, NOT ABA's
 *     checkout URL directly — that URL is not in the Mini App at all any
 *     more. The route looks it up on the Payment row, so the only thing this
 *     button has to know is the reference.
 *  2. It goes through `openExternal` (Telegram's `openLink`), so the checkout
 *     opens in a real browser instead of this WebView.
 *  3. Out there the checkout page is a TOP-LEVEL document in an ordinary
 *     browser, which is the only context where its own `abamobilebank://`
 *     hand-off can raise the OS "…wants to open…" prompt. Fired from inside
 *     the WebView it is dropped (scripted navigation, `window.open` and a
 *     tapped anchor were each tried on-device); fired from inside an iframe
 *     of ABA's page it is dropped again, because a cross-origin subframe
 *     cannot raise the prompt either. That iframe is what this replaced.
 */
export function OpenAbaCheckout({
  tranId,
  className = "",
}: {
  tranId: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic();
        openExternal(checkoutBridgeUrl(window.location.origin, tranId));
      }}
      className={`brand-gradient-bg flex min-h-11 items-center justify-center gap-2 rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white ${className}`}
    >
      <Smartphone className="h-4 w-4" />
      Pay with ABA
    </button>
  );
}
