import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * The bridge out of the Mini App and into ABA's own checkout page.
 *
 * ABA's checkout page hands the customer to the ABA app through an
 * `abamobilebank://` URL, and a custom scheme only reaches the OS from a
 * TOP-LEVEL document in an ordinary browser. Inside Telegram's Mini App
 * WebView it is dropped however it is fired — scripted navigation,
 * `window.open` and a tapped anchor were each tried on-device — and inside an
 * embedded checkout iframe it is dropped again, because a cross-origin
 * subframe cannot raise the prompt either.
 *
 * So the Mini App hands THIS https URL to Telegram's `openLink`, which opens
 * it in a real browser, and this route sends that browser on to PayWay. From
 * there the checkout page is top-level in an ordinary browser and its own
 * hand-off works — which is why nothing of ours needs to fire a scheme any
 * more (see the retired `aba_deeplink` bridge this replaced).
 *
 * Deliberately unauthenticated: the browser that lands here was opened
 * outside the Mini App and carries no Telegram init data, so there is no
 * session to require. The `tranId` is the capability — 8 random base36
 * characters, and all it can do is open a checkout for a payment TO this
 * venue. It is never an open redirect: the target comes from our own
 * database, and is refused below unless it is an https PayWay URL.
 */

/**
 * The only domain this route will ever redirect to.
 *
 * Checked as `host === DOMAIN || host.endsWith("." + DOMAIN)` rather than a
 * bare `includes`/`endsWith` on the raw string, which `evil-payway.com.kh`
 * and `payway.com.kh.evil.com` would both satisfy.
 */
const PAYWAY_DOMAIN = "payway.com.kh";

/** Whether a stored value is a URL we are willing to hand a customer. */
function isPaywayCheckoutUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  // https only: the customer is about to type a payment into this page, and a
  // cleartext hop is not something we will send them on even to the right host.
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  return host === PAYWAY_DOMAIN || host.endsWith(`.${PAYWAY_DOMAIN}`);
}

function page(body: string, status = 200) {
  return new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<title>ABA payment</title><style>` +
      `body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;` +
      `justify-content:center;gap:16px;padding:24px;text-align:center;background:#fff;color:#16151F;` +
      `font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}` +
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
    select: { abaCheckoutUrl: true, status: true },
  });

  if (!payment) {
    return page("<p>We couldn’t find this payment.</p>", 404);
  }

  // Status first, and deliberately before the URL check below.
  //
  // Reversing these two is what shipped to staging, and it was wrong: every
  // payment created before `aba_checkout_url` existed has NULL in it, so the
  // URL check answered for the whole row and told a customer whose payment
  // had already gone through that it "can't be opened" — the most alarming
  // thing we could say to someone who has in fact paid. Whether the payment
  // is still waiting for money is a fact about the payment; whether we have a
  // page to open is a fact about us, and the second one cannot be allowed to
  // speak for the first.
  if (payment.status !== "pending") {
    // Already settled, failed or expired — opening the checkout would let
    // them pay a second time against a reference that is no longer waiting
    // for money.
    return page("<p>This payment is already finished.</p>", 409);
  }

  if (!isPaywayCheckoutUrl(payment.abaCheckoutUrl)) {
    // Still waiting for money, but with nothing to open: a checkout created
    // before this column existed, or a PayWay response that omitted the
    // field. It cannot be recovered — the token inside that URL lives 180
    // seconds — and we will never redirect to whatever happens to be stored,
    // so send them back to start a new one.
    return page(
      "<p>This payment can’t be opened.<br>Go back to the app and start the payment again.</p>",
      404,
    );
  }

  // Straight through to PayWay, with no screen of ours in between.
  //
  // A bare 302, not a tap-through page: such a page is only needed to fire a
  // CUSTOM scheme, which browsers refuse to hop to automatically. We do not
  // fire one. Out here the checkout page is a top-level document in an
  // ordinary browser, which is the one context where its OWN
  // `abamobilebank://` hand-off raises the OS prompt — so the app hand-off is
  // PayWay's to make, and an interstitial of ours could only add a tap to the
  // same journey. `aba_deeplink` is still recorded on the row; nothing reads
  // it.
  const res = NextResponse.redirect(payment.abaCheckoutUrl, 302);
  // The row's status is re-read on every visit; a cached 302 would send a
  // later tap to a checkout that has since been paid or expired.
  res.headers.set("cache-control", "no-store");
  return res;
}
