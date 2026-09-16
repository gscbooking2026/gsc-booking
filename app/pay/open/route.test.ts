import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { findUniqueMock } = vi.hoisted(() => ({ findUniqueMock: vi.fn() }));

vi.mock("@/lib/prisma", () => ({
  prisma: { payment: { findUnique: findUniqueMock } },
}));

const { GET } = await import("./route");

function get(query: string) {
  return GET(new NextRequest(`https://app.example.com/pay/open${query}`));
}

describe("GET /pay/open — the ABA app bridge", () => {
  beforeEach(() => {
    findUniqueMock.mockReset();
  });

  it("serves the stored deeplink as both an auto-navigation and a tappable anchor", async () => {
    // Both, deliberately: the script covers the browsers that allow an
    // automatic hop to a custom scheme, and the anchor covers the ones that
    // only honour a scheme the customer taps.
    findUniqueMock.mockResolvedValue({
      abaDeeplink: "abamobilebank://ababank.com?type=payway&qrcode=0002",
      status: "pending",
    });

    const res = await get("?tranId=GSC-260916-ABCD1234");
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(html).toContain('href="abamobilebank://ababank.com?type=payway&amp;qrcode=0002"');
    expect(html).toContain("location.replace");
    expect(findUniqueMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tranId: "GSC-260916-ABCD1234" } }),
    );
  });

  /* The whole point of looking the target up rather than accepting it: this
   * route is reachable by anyone, so a caller-supplied destination would make
   * our own domain a redirector into an arbitrary payee's banking app. */
  it("never redirects to a target that is not an abamobilebank:// URL", async () => {
    for (const hostile of [
      "https://evil.example.com",
      "javascript:alert(1)",
      "abamobilebank.evil.com://x",
      "",
      null,
    ]) {
      findUniqueMock.mockResolvedValue({ abaDeeplink: hostile, status: "pending" });

      const res = await get("?tranId=GSC-1");
      const html = await res.text();

      expect(res.status, `for ${JSON.stringify(hostile)}`).toBe(404);
      expect(html, `for ${JSON.stringify(hostile)}`).not.toContain("location.replace");
      expect(html).not.toContain("evil.example.com");
    }
  });

  it("404s an unknown reference without disclosing anything", async () => {
    findUniqueMock.mockResolvedValue(null);

    const res = await get("?tranId=GSC-260916-NOPE0000");

    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("abamobilebank");
  });

  /* Opening the app for a reference that is no longer waiting for money
   * invites a second payment against a booking already paid for. */
  it("refuses a payment that is no longer pending", async () => {
    for (const status of ["confirmed", "failed", "expired"]) {
      findUniqueMock.mockResolvedValue({
        abaDeeplink: "abamobilebank://ababank.com?x=1",
        status,
      });

      const res = await get("?tranId=GSC-1");

      expect(res.status, `for status ${status}`).toBe(409);
      expect(await res.text()).not.toContain("location.replace");
    }
  });

  it("400s when no reference is given, without touching the database", async () => {
    const res = await get("");

    expect(res.status).toBe(400);
    expect(findUniqueMock).not.toHaveBeenCalled();
  });
});
