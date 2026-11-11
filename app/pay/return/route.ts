import { NextRequest, NextResponse } from "next/server";

/**
 * PayWay's `continue_success_url` and `cancel_url` (cancel 2026-11-10,
 * success 2026-11-11 — see `checkoutReturnUrl` in lib/core/payments.ts).
 *
 * PayWay loads both INSIDE its checkout iframe — the back arrow on its QR
 * page, and the button on its hosted success screen — so this must never be
 * a Mini App page: that booted the whole app inside ABA's sheet. Embedded, it
 * only posts the outcome to the Mini App, whose ABA popup hook
 * (aba-popup-checkout.tsx) closes the sheet: `gscCheckoutCancelled` as if the
 * customer had closed it, `gscCheckoutDone` quietly, leaving the payment poll
 * to show the receipt. Opened top-level, it sends the visit on to where these
 * URLs used to point: the page that started the checkout, `?tranId=…`
 * (`&cancelled=1`).
 *
 * No database read: it acts on nothing but the reference, and the parent
 * only listens to the iframe it opened, for the checkout it is showing.
 */

/** Our tran_ids: "GSC-YYMMDD-XXXXXXXX" (generateTranId), ≤ 20 chars. */
const TRAN_ID = /^[A-Za-z0-9-]{1,20}$/;

/** Where a top-level visit goes — built here, never taken from the query. */
function returnPath(to: string | null, tranId: string, cancelled: boolean) {
  const page = to === "home" ? "/" : "/book";
  const path = `${page}?tranId=${encodeURIComponent(tranId)}`;
  return cancelled ? `${path}&cancelled=1` : path;
}

function inScript(value: string): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

export function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const tranId = params.get("tranId") ?? "";
  if (!TRAN_ID.test(tranId)) {
    return new NextResponse("Missing payment reference.", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const cancelled = params.get("cancelled") === "1";
  const back = returnPath(params.get("to"), tranId, cancelled);
  const key = cancelled ? "gscCheckoutCancelled" : "gscCheckoutDone";

  return new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<title>ABA payment</title></head><body style="margin:0;background:#fff">` +
      `<script>` +
      `var tranId=${inScript(tranId)};` +
      // "*": the message is only the reference, and the Mini App may sit on
      // another host than ABA_PAYWAY_CONTINUE_SUCCESS_URL in development.
      // The receiver checks it came from ABA's iframe, for its own checkout.
      `if (window.parent !== window) window.parent.postMessage({ ${key}: tranId }, "*");` +
      `else location.replace(${inScript(back)});` +
      `</script></body></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}
