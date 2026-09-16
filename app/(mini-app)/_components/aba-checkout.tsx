"use client";

import { Smartphone } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import { haptic } from "../_lib/telegram";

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
 * The hand-off into the ABA app.
 *
 * An anchor, not a button calling `window.location.assign()`. ABA's
 * `abapay_deeplink` is a custom URI scheme — `abamobilebank://ababank.com?…`,
 * not https — and a scripted navigation to an unknown scheme is dropped
 * silently by Telegram's WebView (and by iOS WKWebView generally). A real
 * anchor the customer taps carries genuine user activation, which is what
 * lets the OS hand the scheme to the installed app.
 *
 * For the same reason this is never fired automatically after a checkout
 * resolves: that code path runs after an `await`, so it has no user
 * activation left to spend and is blocked outright. The QR above is the
 * fallback whenever the hand-off does not land.
 */
export function OpenAbaAppLink({
  deeplink,
  className = "",
}: {
  deeplink: string;
  className?: string;
}) {
  return (
    <a
      href={deeplink}
      onClick={() => haptic()}
      className={`brand-gradient-bg flex min-h-11 items-center justify-center gap-2 rounded-full text-[12.5px] font-bold uppercase tracking-wide text-white ${className}`}
    >
      <Smartphone className="h-4 w-4" />
      Open ABA app to pay
    </a>
  );
}
