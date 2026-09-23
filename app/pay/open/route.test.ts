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

  /* The customer is always shown PayWay's own checkout page — its QR, and
   * whatever else PayWay offers there — never an interstitial of ours. A
   * stored deeplink is still written by checkout creation, but no longer
   * changes where this route sends anyone, nor ever reaches the response. */
  it("redirects to the checkout page even when a deeplink is stored", async () => {
    for (const deeplink of [DEEPLINK, "javascript:alert(1)", "", null]) {
      findUniqueMock.mockResolvedValue({
        abaCheckoutUrl: CHECKOUT,
        abaDeeplink: deeplink,
        status: "pending",
      });

      for (const ua of [IOS_UA, ANDROID_UA]) {
        const res = await get("?tranId=GSC-1", ua);
        const label = `for ${JSON.stringify(deeplink)} on ${ua === IOS_UA ? "iOS" : "Android"}`;

        expect(res.status, label).toBe(302);
        expect(res.headers.get("location"), label).toBe(CHECKOUT);
        expect(res.headers.get("cache-control"), label).toContain("no-store");
        expect(await res.text(), label).not.toContain("abamobilebank");
      }
    }
  });

  it("400s when no reference is given, without touching the database", async () => {
    const res = await get("");

    expect(res.status).toBe(400);
    expect(findUniqueMock).not.toHaveBeenCalled();
  });
});
