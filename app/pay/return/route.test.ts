import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";

function get(query: string) {
  return GET(new NextRequest(`https://app.example.com/pay/return${query}`));
}

// PayWay loads its continue_success_url and cancel_url inside its checkout
// iframe (2026-11-10/11), so this page only tells the Mini App the outcome —
// and sends a top-level visit on to where those URLs used to point.
describe("GET /pay/return", () => {
  it("posts gscCheckoutCancelled to the parent for a cancel", async () => {
    const html = await get("?to=book&tranId=GSC-261110-ABCD1234&cancelled=1").text();

    expect(html).toContain('var tranId="GSC-261110-ABCD1234"');
    expect(html).toContain("window.parent.postMessage({ gscCheckoutCancelled: tranId }");
  });

  it("posts gscCheckoutDone to the parent for a success", async () => {
    const html = await get("?to=book&tranId=GSC-1").text();

    expect(html).toContain("window.parent.postMessage({ gscCheckoutDone: tranId }");
    expect(html).not.toContain("gscCheckoutCancelled");
  });

  it.each([
    ["?to=book&tranId=GSC-1&cancelled=1", "/book?tranId=GSC-1&cancelled=1"],
    ["?to=book&tranId=GSC-1", "/book?tranId=GSC-1"],
    ["?to=home&tranId=GSC-1&cancelled=1", "/?tranId=GSC-1&cancelled=1"],
    ["?to=home&tranId=GSC-1", "/?tranId=GSC-1"],
  ])("sends a top-level visit for %s on to %s", async (query, path) => {
    const html = await get(query).text();

    expect(html).toContain(`location.replace(${JSON.stringify(path)})`);
  });

  it("never redirects to anything taken from the query", async () => {
    const html = await get("?to=https://evil.example&tranId=GSC-1").text();

    expect(html).toContain('location.replace("/book?tranId=GSC-1")');
    expect(html).not.toContain("evil.example");
  });

  it.each(["", "?tranId=", "?tranId=%3Cscript%3E", "?tranId=GSC-1%22%3Balert(1)"])(
    "refuses a missing or malformed reference (%s)",
    async (query) => {
      const res = await get(query);

      expect(res.status).toBe(400);
      expect(await res.text()).not.toContain("<script>");
    },
  );

  it("is never cached", async () => {
    const res = await get("?to=book&tranId=GSC-1");

    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
