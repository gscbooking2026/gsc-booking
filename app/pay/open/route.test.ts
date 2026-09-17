import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { findUniqueMock } = vi.hoisted(() => ({ findUniqueMock: vi.fn() }));

vi.mock("@/lib/prisma", () => ({
  prisma: { payment: { findUnique: findUniqueMock } },
}));

const { GET } = await import("./route");

const CHECKOUT = "https://checkout-sandbox.payway.com.kh/c/abc123";

function get(query: string) {
  return GET(new NextRequest(`https://app.example.com/pay/open${query}`));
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

  it("400s when no reference is given, without touching the database", async () => {
    const res = await get("");

    expect(res.status).toBe(400);
    expect(findUniqueMock).not.toHaveBeenCalled();
  });
});
