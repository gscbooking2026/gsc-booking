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
const DESKTOP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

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

  /* iPhone: PayWay's checkout page is QR-only, and a QR can't be scanned
   * from the phone showing it. So an iPhone with a stored ABA deeplink gets
   * our "Open ABA app" page instead — fired on load and offered as a tap,
   * with PayWay's QR page one tap away. Verified end to end on 2026-09-24
   * (Safari "Open in …?" → ABA → approved). */
  it("serves iPhones the Open-ABA-app page when a deeplink is stored", async () => {
    findUniqueMock.mockResolvedValue({
      abaCheckoutUrl: CHECKOUT,
      abaDeeplink: DEEPLINK,
      status: "pending",
    });

    const res = await get("?tranId=GSC-1", IOS_UA);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(body).toContain("Open ABA app");
    expect(body).toContain(`href="${DEEPLINK.replace(/&/g, "&amp;")}"`);
    expect(body).toContain(`location.replace(${JSON.stringify(DEEPLINK)})`);
    expect(body).toContain(`href="${CHECKOUT}"`);
    expect(body).toContain("Pay with QR instead");
  });

  /* Android is deliberately left on PayWay's page for now: its hand-off
   * (intent://) reached the Play Store in the spike but could not be taken
   * to a completed sandbox payment. Desktop never gets the app page either —
   * there is no ABA app there, and this route is loaded inside ABA's popup on
   * Telegram Desktop/Web, where a scheme can't fire. */
  it.each([
    ["Android", ANDROID_UA],
    ["desktop", DESKTOP_UA],
    ["no user agent", ""],
  ])("keeps redirecting %s to PayWay's page even with a deeplink", async (_label, ua) => {
    findUniqueMock.mockResolvedValue({
      abaCheckoutUrl: CHECKOUT,
      abaDeeplink: DEEPLINK,
      status: "pending",
    });

    const res = await get("?tranId=GSC-1", ua);

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(CHECKOUT);
    expect(await res.text()).not.toContain("abamobilebank");
  });

  /* Inside ABA's popup (bottom sheet on phones) this route is loaded in an
   * iframe — with the phone's own user agent. The app page can't work there
   * (a scheme is dropped inside Telegram's WebView and a subframe), and it
   * would replace PayWay's page, whose own app button is what the popup
   * intercepts. So the popup's form says `embed=1`, and embedded always means
   * PayWay's page. Found on-device, 2026-09-24. */
  it("redirects to PayWay's page when embedded in ABA's popup, even on an iPhone", async () => {
    findUniqueMock.mockResolvedValue({
      abaCheckoutUrl: CHECKOUT,
      abaDeeplink: DEEPLINK,
      status: "pending",
    });

    const res = await get("?tranId=GSC-1&embed=1", IOS_UA);

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(CHECKOUT);
    expect(await res.text()).not.toContain("abamobilebank");
  });

  /* A row is only as trustworthy as whatever wrote it: only the ABA scheme
   * is ever put on the page. Anything else — or nothing — is PayWay's page. */
  it("redirects an iPhone to PayWay's page when the stored deeplink is missing or not ABA's", async () => {
    for (const deeplink of ["javascript:alert(1)", "https://evil.example", "", null, undefined]) {
      findUniqueMock.mockResolvedValue({
        abaCheckoutUrl: CHECKOUT,
        abaDeeplink: deeplink,
        status: "pending",
      });

      const res = await get("?tranId=GSC-1", IOS_UA);
      const label = `for ${JSON.stringify(deeplink)}`;

      expect(res.status, label).toBe(302);
      expect(res.headers.get("location"), label).toBe(CHECKOUT);
    }
  });

  it("never serves the app page for a payment that is no longer pending", async () => {
    findUniqueMock.mockResolvedValue({
      abaCheckoutUrl: CHECKOUT,
      abaDeeplink: DEEPLINK,
      status: "confirmed",
    });

    const res = await get("?tranId=GSC-1", IOS_UA);

    expect(res.status).toBe(409);
    expect(await res.text()).not.toContain("abamobilebank");
  });

  it("keeps a deeplink carrying markup inert on the page", async () => {
    const hostile = 'abamobilebank://x?q="></a><script>alert(1)</script>';
    findUniqueMock.mockResolvedValue({
      abaCheckoutUrl: CHECKOUT,
      abaDeeplink: hostile,
      status: "pending",
    });

    const body = await (await get("?tranId=GSC-1", IOS_UA)).text();

    expect(body).not.toContain("<script>alert(1)</script>");
    expect(body).not.toContain('"></a>');
  });

  it("400s when no reference is given, without touching the database", async () => {
    const res = await get("");

    expect(res.status).toBe(400);
    expect(findUniqueMock).not.toHaveBeenCalled();
  });

  /* On Telegram Desktop/Web this route is loaded inside ABA's checkout popup
   * (aba-popup-checkout.tsx). The plugin covers its iframe with a white
   * loading spinner and only removes it when the framed page posts
   * `{frameHeight}` — PayWay's own pages do; ours must too, or a refusal
   * ("already finished", "can't be opened") sits hidden under a spinner
   * forever. Only when framed: a top-level browser tab has no parent to tell. */
  it.each([
    ["an already-finished payment (409)", { abaCheckoutUrl: CHECKOUT, status: "confirmed" }],
    ["a pending payment with no URL (404)", { abaCheckoutUrl: null, status: "pending" }],
    ["an unknown reference (404)", null],
  ])("tells ABA's popup its height on %s", async (_label, row) => {
    findUniqueMock.mockResolvedValue(row);

    const body = await (await get("?tranId=GSC-1")).text();

    expect(body).toContain("parent !== window");
    expect(body).toContain("parent.postMessage({ frameHeight:");
  });
});
