import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { findUniqueMock } = vi.hoisted(() => ({ findUniqueMock: vi.fn() }));

vi.mock("@/lib/prisma", () => ({
  prisma: { payment: { findUnique: findUniqueMock } },
}));

const { GET } = await import("./route");

const CHECKOUT = "https://checkout-sandbox.payway.com.kh/c/abc123";
const DEEPLINK = "abamobilebank://ababank.com?type=payway&qrcode=0002";

/** Real strings, so the Android test fails if the sniff is written too loosely. */
const IOS_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

function get(query: string, ua: string = IOS_UA) {
  return GET(
    new NextRequest(`https://app.example.com/pay/open${query}`, {
      headers: { "user-agent": ua },
    }),
  );
}

describe("GET /pay/open — the bridge to ABA's checkout page", () => {
  beforeEach(() => {
    findUniqueMock.mockReset();
  });

  /* The whole point of leaving the Mini App: this lands as a TOP-LEVEL
   * document in an ordinary browser, which is the only context where ABA's
   * own page can fire `abamobilebank://` and raise the OS prompt. Inside
   * Telegram's WebView — or inside an iframe of ours — it cannot. */
  it("redirects to the stored PayWay checkout page", async () => {
    findUniqueMock.mockResolvedValue({ abaCheckoutUrl: CHECKOUT, status: "pending" });

    const res = await get("?tranId=GSC-260916-ABCD1234");

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(CHECKOUT);
    expect(findUniqueMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tranId: "GSC-260916-ABCD1234" } }),
    );
  });

  /* A checkout is single-use and short-lived; a cached 302 would send a
   * later tap to a dead page instead of re-checking the row's status. */
  it("is never cached", async () => {
    findUniqueMock.mockResolvedValue({ abaCheckoutUrl: CHECKOUT, status: "pending" });

    const res = await get("?tranId=GSC-1");

    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  /* The reason the target is looked up rather than accepted from the caller:
   * this route is reachable by anyone, so a caller-supplied destination would
   * turn our own domain into an open redirector. The stored value is checked
   * too — a row is only as trustworthy as whatever wrote it. */
  it("never redirects anywhere but an https PayWay host", async () => {
    for (const hostile of [
      "https://evil.example.com/c/1",
      // Right domain, wrong scheme — a downgrade we won't hand a customer.
      "http://checkout.payway.com.kh/c/1",
      "javascript:alert(1)",
      // Suffix-match traps: neither of these is payway.com.kh.
      "https://evil-payway.com.kh/c/1",
      "https://payway.com.kh.evil.com/c/1",
      "not a url at all",
      "",
      null,
    ]) {
      findUniqueMock.mockResolvedValue({ abaCheckoutUrl: hostile, status: "pending" });

      const res = await get("?tranId=GSC-1");
      const body = await res.text();

      expect(res.status, `for ${JSON.stringify(hostile)}`).toBe(404);
      expect(res.headers.get("location"), `for ${JSON.stringify(hostile)}`).toBeNull();
      expect(body, `for ${JSON.stringify(hostile)}`).not.toContain("evil");
    }
  });

  it("404s an unknown reference without disclosing anything", async () => {
    findUniqueMock.mockResolvedValue(null);

    const res = await get("?tranId=GSC-260916-NOPE0000");

    expect(res.status).toBe(404);
    expect(res.headers.get("location")).toBeNull();
  });

  /* Opening the checkout for a reference that is no longer waiting for money
   * invites a second payment against a booking already paid for. */
  it("refuses a payment that is no longer pending", async () => {
    for (const status of ["confirmed", "failed", "expired"]) {
      findUniqueMock.mockResolvedValue({ abaCheckoutUrl: CHECKOUT, status });

      const res = await get("?tranId=GSC-1");

      expect(res.status, `for status ${status}`).toBe(409);
      expect(res.headers.get("location"), `for status ${status}`).toBeNull();
    }
  });

  /* Found on staging. Every payment created before `aba_checkout_url` existed
   * has NULL in it, so the URL check — which used to run first — answered for
   * the whole row and told a customer whose payment had already gone through
   * that it "can't be opened". Status is a fact about the payment and has to
   * be reported before the absence of a URL to open it with. */
  it("tells a settled payment it is finished even when it has no URL to open", async () => {
    findUniqueMock.mockResolvedValue({ abaCheckoutUrl: null, status: "confirmed" });

    const res = await get("?tranId=GSC-260917-NSUUSYJQ");

    expect(res.status).toBe(409);
    expect(await res.text()).toContain("already finished");
  });

  /* A pending payment with nothing stored is the one genuinely stuck case:
   * opened before the column existed and still waiting. It cannot be
   * resurrected — the checkout token in that URL lives 180 seconds — so the
   * honest answer is to send them back to start a new one. */
  it("404s a pending payment that has no stored checkout URL", async () => {
    findUniqueMock.mockResolvedValue({ abaCheckoutUrl: null, status: "pending" });

    const res = await get("?tranId=GSC-1");

    expect(res.status).toBe(404);
    expect(res.headers.get("location")).toBeNull();
  });

  /* Straight into the ABA app, skipping PayWay's page.
   *
   * Not an optimisation — PayWay's page CANNOT do this hand-off when it is the
   * top-level document. Every route to the app in their checkout bundle ends
   * in `window.parent.postMessage({openApp})`: it is built to sit in a
   * merchant's iframe and have the parent navigate. Standalone, `window.parent`
   * is itself, nothing listens, and their button does nothing at all. So the
   * navigation has to be ours.
   *
   * Both forms are served together: the script covers browsers that allow an
   * automatic hop to a scheme, the anchor covers the ones that only honour a
   * scheme the customer taps. */
  it("serves a page that auto-fires the stored deeplink and offers it as a tap", async () => {
    findUniqueMock.mockResolvedValue({
      abaCheckoutUrl: CHECKOUT,
      abaDeeplink: DEEPLINK,
      status: "pending",
    });

    const res = await get("?tranId=GSC-1");
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(html).toContain("location.replace");
    expect(html).toContain('href="abamobilebank://ababank.com?type=payway&amp;qrcode=0002"');
  });

  /* Android is why this page exists in the shape it does. Chrome will not hop
   * to a bare custom scheme, which is exactly why PayWay's own bundle builds
   * an `intent://` URL there and never uses the plain one — the package names
   * the app to open, and `browser_fallback_url` sends a customer without ABA
   * installed to the Play Store rather than to a dead tab. Derived from the
   * stored deeplink, which already carries the `qrcode` payload. */
  it("hands Android an intent:// URL naming the package, with a Play Store fallback", async () => {
    findUniqueMock.mockResolvedValue({
      abaCheckoutUrl: CHECKOUT,
      abaDeeplink: DEEPLINK,
      status: "pending",
    });

    const html = await (await get("?tranId=GSC-1", ANDROID_UA)).text();

    expect(html).toContain("intent://ababank.com?type=payway&amp;qrcode=0002#Intent;");
    expect(html).toContain("package=com.paygo24.ibank;");
    expect(html).toContain("S.browser_fallback_url=https://play.google.com/store/apps/details?id=com.paygo24.ibank;");
    expect(html).toContain("scheme=abamobilebank;end;");
    // The bare scheme must not be what Android is asked to open.
    expect(html).not.toContain('href="abamobilebank://');
  });

  /* Nobody on a desktop browser has an ABA app to open. The QR on PayWay's
   * own page is their whole path to paying, so it has to be reachable here. */
  it("offers the PayWay checkout on that page as the fallback", async () => {
    findUniqueMock.mockResolvedValue({
      abaCheckoutUrl: CHECKOUT,
      abaDeeplink: DEEPLINK,
      status: "pending",
    });

    const html = await (await get("?tranId=GSC-1")).text();

    expect(html).toContain(`href="${CHECKOUT}"`);
  });

  it("does not cache the deeplink page either", async () => {
    findUniqueMock.mockResolvedValue({
      abaCheckoutUrl: CHECKOUT,
      abaDeeplink: DEEPLINK,
      status: "pending",
    });

    const res = await get("?tranId=GSC-1");

    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  /* The deeplink becomes an `href` on our own domain, so a stored value that
   * is not ABA's scheme must never reach the page. Falling through to the
   * checkout redirect is the safe answer: the customer can still pay. */
  it("falls through to the checkout redirect when the stored deeplink is not ABA's scheme", async () => {
    for (const hostile of [
      "https://evil.example.com",
      "javascript:alert(1)",
      "abamobilebank.evil.com://x",
      "  abamobilebank://x",
      "",
      null,
    ]) {
      findUniqueMock.mockResolvedValue({
        abaCheckoutUrl: CHECKOUT,
        abaDeeplink: hostile,
        status: "pending",
      });

      const res = await get("?tranId=GSC-1");

      expect(res.status, `for ${JSON.stringify(hostile)}`).toBe(302);
      expect(res.headers.get("location"), `for ${JSON.stringify(hostile)}`).toBe(CHECKOUT);
    }
  });

  /* ABA's deeplink always carries query parameters, so an unescaped `&` in
   * the href would truncate it at the first one and open the app with a
   * payload missing everything after `type=payway`. */
  it("escapes the deeplink's ampersands rather than truncating the href", async () => {
    findUniqueMock.mockResolvedValue({
      abaCheckoutUrl: CHECKOUT,
      abaDeeplink: "abamobilebank://ababank.com?a=1&b=2&c=3",
      status: "pending",
    });

    const html = await (await get("?tranId=GSC-1")).text();

    expect(html).toContain('href="abamobilebank://ababank.com?a=1&amp;b=2&amp;c=3"');
    expect(html).not.toContain('href="abamobilebank://ababank.com?a=1&b=2&c=3"');
  });

  /* JSON.stringify leaves `/` bare, so a value carrying `</script>` would end
   * the tag and turn the rest into markup. The row is written from PayWay's
   * response, which is not a place we get to assume about. */
  it("cannot be broken out of the script tag", async () => {
    findUniqueMock.mockResolvedValue({
      abaCheckoutUrl: CHECKOUT,
      abaDeeplink: "abamobilebank://x?q=</script><img src=x onerror=alert(1)>",
      status: "pending",
    });

    const html = await (await get("?tranId=GSC-1")).text();

    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).toContain("\\u003c/script>");
    expect(html).not.toContain("<img");
  });

  it("400s when no reference is given, without touching the database", async () => {
    const res = await get("");

    expect(res.status).toBe(400);
    expect(findUniqueMock).not.toHaveBeenCalled();
  });
});
