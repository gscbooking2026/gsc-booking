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

/**
 * The only scheme this route will ever put in an `href`.
 *
 * A stored deeplink becomes a link on our own domain, so it is checked the
 * same way the checkout URL is — a row is only as trustworthy as whatever
 * wrote it. Anything else falls through to the checkout redirect rather than
 * being rendered: the customer can still pay, and nothing of ours points at a
 * target we did not recognise.
 */
const ABA_SCHEME = "abamobilebank://";

/** ABA Mobile on the Play Store — PayWay's own `PAYWAY_ANDRIOD_PACKAGE`. */
const ABA_ANDROID_PACKAGE = "com.paygo24.ibank";
const ABA_ANDROID_STORE =
  "https://play.google.com/store/apps/details?id=com.paygo24.ibank";

/** Whether a stored value is a deeplink we are willing to put on the page. */
function isAbaDeeplink(value: string | null | undefined): value is string {
  return Boolean(value?.startsWith(ABA_SCHEME));
}

/**
 * The URL that actually opens ABA Mobile, which is not the same string on
 * every platform.
 *
 * Android gets an `intent://` URL and never the bare scheme. Chrome will not
 * hop to an unrecognised custom scheme, which is exactly why PayWay's own
 * checkout bundle builds this form for Android and uses the plain one only
 * elsewhere. `package` names the app to open, and `browser_fallback_url`
 * sends a customer who doesn't have ABA installed to the Play Store instead
 * of leaving them on a dead tab.
 *
 * Built from the stored deeplink rather than from `qr_string`: the payload
 * after the scheme is byte-identical in both forms, so there is nothing extra
 * to persist. Matches PayWay's template exactly, fallback URL uninterpolated
 * and all — they are the reference implementation for a device we cannot test
 * from here.
 */
function handoffUrl(deeplink: string, userAgent: string | null): string {
  if (!userAgent || !/android/i.test(userAgent)) return deeplink;
  const target = deeplink.slice(ABA_SCHEME.length);
  return (
    `intent://${target}#Intent;package=${ABA_ANDROID_PACKAGE};` +
    `S.browser_fallback_url=${ABA_ANDROID_STORE};scheme=abamobilebank;end;`
  );
}

/** For a value going into a double-quoted HTML attribute. */
function attr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

/**
 * For a value going into a `<script>` body.
 *
 * `JSON.stringify` alone is not enough: it leaves `/` bare, so a value
 * carrying `</script>` would close the tag and turn everything after it into
 * markup. Escaping `<` closes that off while leaving the string the script
 * sees unchanged.
 */
function inScript(value: string): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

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
      `a.cta{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 24px;` +
      `border-radius:999px;background:#1E3FBF;color:#fff;font-weight:700;text-decoration:none}` +
      `a.alt{color:#1E3FBF;font-size:13px}` +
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
    select: { abaCheckoutUrl: true, abaDeeplink: true, status: true },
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

  // Straight into the ABA app, skipping PayWay's page.
  //
  // The hand-off has to be ours, because PayWay's page cannot make it when it
  // is the top-level document: every route to the app in their checkout
  // bundle ends in `window.parent.postMessage({openApp})` — it is built to sit
  // inside a merchant's iframe and have the parent do the navigating. Opened
  // standalone, `window.parent` is itself, nothing is listening, and their
  // "open the app" button does nothing at all. Verified by reading their
  // shipped bundle: zero `location.href` or `location.replace` in it.
  //
  // A page rather than a redirect to the scheme, because a *redirect* to a
  // custom scheme is what browsers most often drop, where a top-level
  // document that fires one reaches the OS. Both forms are served together on
  // purpose: the script covers browsers that allow the automatic hop, the
  // anchor covers the ones that only honour a scheme the customer taps.
  // Nothing navigates on its own after that first attempt — a timed
  // fall-through to the checkout would be free to fire while iOS still has
  // its "…wants to open…" prompt up, and navigate out from under the answer.
  //
  // The checkout link is the path for everyone the scheme cannot serve: a
  // desktop browser has no ABA app to open, and its QR is how that customer
  // pays.
  if (isAbaDeeplink(payment.abaDeeplink)) {
    const handoff = handoffUrl(payment.abaDeeplink, req.headers.get("user-agent"));
    return page(
      `<p>Opening the ABA app…</p>` +
        `<a class="cta" href="${attr(handoff)}">Open ABA app</a>` +
        `<p>If nothing happens, tap the button above.</p>` +
        `<a class="alt" href="${attr(payment.abaCheckoutUrl)}">Pay with QR instead</a>` +
        `<script>location.replace(${inScript(handoff)})</script>`,
    );
  }

  // No deeplink stored — a PayWay response that omitted it, or a checkout
  // opened before that column was filled. Those still go to PayWay's page: its
  // QR works there even though its app hand-off does not.
  const res = NextResponse.redirect(payment.abaCheckoutUrl, 302);
  // The row's status is re-read on every visit; a cached 302 would send a
  // later tap to a checkout that has since been paid or expired.
  res.headers.set("cache-control", "no-store");
  return res;
}
