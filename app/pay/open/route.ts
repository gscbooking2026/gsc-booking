import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * The bridge that actually opens the ABA app.
 *
 * ABA's `abapay_deeplink` is an `abamobilebank://` URL, and a custom scheme
 * only reaches the OS from a TOP-LEVEL document in an ordinary browser. Inside
 * Telegram's Mini App WebView it is dropped however it is fired — scripted
 * navigation, `window.open` and a tapped anchor were each tried on-device —
 * and inside the embedded checkout iframe it is dropped again, because a
 * cross-origin subframe cannot raise the prompt either.
 *
 * So the Mini App hands THIS https URL to Telegram's `openLink`, which opens
 * it in a real browser, and this page fires the scheme from there.
 *
 * Deliberately unauthenticated: the browser that lands here was opened outside
 * the Mini App and carries no Telegram init data, so there is no session to
 * require. The `tranId` is the capability — 8 random base36 characters, and
 * all it can do is pre-fill ABA with a payment TO this venue. It is never an
 * open redirect: the target comes from our own database, and is refused below
 * unless it is an `abamobilebank://` URL.
 */

/** The only scheme this route will ever redirect to. */
const ALLOWED_PREFIX = "abamobilebank://";

function page(body: string, status = 200) {
  return new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<title>Open ABA</title><style>` +
      `body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;` +
      `justify-content:center;gap:16px;padding:24px;text-align:center;background:#fff;color:#16151F;` +
      `font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}` +
      `a.cta{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 24px;` +
      `border-radius:999px;background:#1E3FBF;color:#fff;font-weight:700;text-decoration:none}` +
      `p{margin:0;color:#6B685F;font-size:13px}` +
      `</style></head><body>${body}</body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

export async function GET(req: NextRequest) {
  const tranId = req.nextUrl.searchParams.get("tranId");
  if (!tranId) return page("<p>Missing payment reference.</p>", 400);

  const payment = await prisma.payment.findUnique({
    where: { tranId },
    select: { abaDeeplink: true, status: true },
  });

  if (!payment?.abaDeeplink || !payment.abaDeeplink.startsWith(ALLOWED_PREFIX)) {
    // Either an unknown reference, a checkout opened before this column
    // existed, or a PayWay response with no deeplink in it. Never redirect to
    // whatever happens to be stored — say so plainly and let the customer go
    // back to the QR.
    return page(
      "<p>This payment can’t be opened in the ABA app.<br>Scan the QR on the payment screen instead.</p>",
      404,
    );
  }

  if (payment.status !== "pending") {
    // Already settled, failed or expired — opening the app would let them pay
    // a second time against a reference that is no longer waiting for money.
    return page("<p>This payment is already finished.</p>", 409);
  }

  const deeplink = payment.abaDeeplink;
  const escaped = deeplink.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

  // A page rather than a bare 302. Telegram's in-app browser is one of the
  // places this may land, and an automatic hop to a custom scheme is exactly
  // what such a browser may refuse; a visible anchor the customer taps is the
  // navigation most likely to be honoured. The script tries first so the
  // common case needs no tap, and the anchor is the fallback that is always
  // there if it does not.
  return page(
    `<p>Opening the ABA app…</p>` +
      `<a class="cta" href="${escaped}">Open ABA app</a>` +
      `<p>If nothing happens, tap the button above,<br>or go back and scan the QR.</p>` +
      `<script>location.replace(${JSON.stringify(deeplink)})</script>`,
  );
}
