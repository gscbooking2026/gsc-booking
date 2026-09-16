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
 * The hand-off into the ABA app, over the embedded checkout.
 *
 * Three links in a chain, each one because the shorter version does not work:
 *
 *  1. It opens `/pay/open?tranId=…`, an https page of ours, NOT ABA's
 *     `abamobilebank://` deeplink directly. Telegram's WebView drops a custom
 *     scheme however it is fired from in here — scripted navigation,
 *     `window.open`, and a tapped anchor were each tried on-device.
 *  2. It goes through `openExternal` (Telegram's `openLink`), so that page
 *     opens in a real browser instead of this WebView. Only a TOP-LEVEL
 *     document in an ordinary browser can raise the OS "…wants to open…"
 *     prompt — which is also why ABA's own page, sitting in the iframe behind
 *     this button, cannot raise it either.
 *  3. That page then fires the scheme, where it finally works.
 *
 * An absolute URL, because `openLink` requires one.
 */
export function OpenAbaAppLink({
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
        openExternal(`${window.location.origin}/pay/open?tranId=${encodeURIComponent(tranId)}`);
      }}
      className={`brand-gradient-bg flex min-h-11 items-center justify-center gap-2 rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white ${className}`}
    >
      <Smartphone className="h-4 w-4" />
      Open ABA app to pay
    </button>
  );
}
