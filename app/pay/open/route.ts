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
 * it in a real browser. On an iPhone with a stored `abaDeeplink`, this route
 * serves an "Opening the ABA app…" page that fires it (see below). Everywhere
 * else — Android, desktop, and inside ABA's popup (`embed=1`, on every
 * Telegram client) — it sends the browser straight on to PayWay's checkout page
 * (`abaCheckoutUrl`), where the customer pays by QR.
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

/** The only scheme this route will ever put on a page. */
const ABA_SCHEME = "abamobilebank://";

/** Whether a stored value is an ABA deeplink we are willing to render. */
function isAbaDeeplink(value: string | null | undefined): value is string {
  return Boolean(value?.startsWith(ABA_SCHEME));
}

/**
 * iPhone/iPad/iPod only. Android is deliberately left on PayWay's page: its
 * `intent://` hand-off reached the Play Store in the 2026-09-24 spike but
 * could not be taken to a completed sandbox payment (no ABA sandbox app on
 * the test device). Desktop never gets the app page — there is no ABA app
 * there, and on Telegram Desktop/Web this route loads inside ABA's popup.
 */
function isIos(userAgent: string | null): boolean {
  return /iPhone|iPad|iPod/i.test(userAgent ?? "");
}

/** For a value going into a double-quoted HTML attribute. */
function attr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** For a value going into a `<script>` body: `JSON.stringify` leaves `/`
 *  bare, so `</script>` inside it would close the tag — escaping `<` stops
 *  that without changing the string the script sees. */
function inScript(value: string): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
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
      `</style></head><body>${body}` +
      // Loaded inside ABA's checkout popup on Telegram Desktop/Web
      // (aba-popup-checkout.tsx): the plugin hides its iframe under a loading
      // spinner until the framed page posts `{frameHeight}`, as PayWay's own
      // pages do. Without this, the message above is never seen. Carries no
      // data but a height, so any parent may read it.
      `<script>if (parent !== window) parent.postMessage({ frameHeight: ` +
      `document.documentElement.scrollHeight }, "*");</script>` +
      `</body></html>`,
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

  // iPhone: straight into the ABA app. PayWay's page for this payment is a
  // QR, which can't be scanned from the phone displaying it, and its own
  // "open the app" only works inside a merchant's iframe (it posts `openApp`
  // to a parent that, opened standalone, doesn't exist). Here, as a top-level
  // page in Safari, firing the scheme raises iOS's "Open in …?" prompt —
  // verified end to end on 2026-09-24 through to an approved payment.
  //
  // Fired on load for the no-extra-tap case, and offered as a tap for when
  // the prompt was dismissed. Nothing navigates on its own after that: a
  // timed fall-through could fire under the open prompt. PayWay's QR page
  // stays one tap away.
  //
  // Never when embedded: ABA's popup (bottom sheet on phones) loads this
  // route in an iframe with the phone's own user agent, where a scheme can't
  // fire, and where PayWay's page — whose app button the popup intercepts —
  // is what belongs. The popup's form says so with `embed=1`.
  const embedded = req.nextUrl.searchParams.get("embed") === "1";
  if (
    !embedded &&
    isIos(req.headers.get("user-agent")) &&
    isAbaDeeplink(payment.abaDeeplink)
  ) {
    return page(
      `<p style="color:#16151F;font-size:15px">Opening the ABA app…</p>` +
        `<a href="${attr(payment.abaDeeplink)}" style="display:block;padding:14px 28px;` +
        `border-radius:999px;background:#1E3FBF;color:#fff;font-weight:700;` +
        `text-decoration:none">Open ABA app</a>` +
        `<p>If nothing happens, tap the button above.</p>` +
        `<a href="${attr(payment.abaCheckoutUrl)}" style="color:#1E3FBF;font-size:13px">` +
        `Pay with QR instead</a>` +
        `<script>location.replace(${inScript(payment.abaDeeplink)})</script>`,
    );
  }

  // Straight to PayWay's checkout page — the customer pays there.
  const res = NextResponse.redirect(payment.abaCheckoutUrl, 302);
  // The row's status is re-read on every visit; a cached 302 would send a
  // later tap to a checkout that has since been paid or expired.
  res.headers.set("cache-control", "no-store");
  return res;
}
