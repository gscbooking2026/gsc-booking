import { describe, expect, it } from "vitest";
import { checkoutBridgeUrl } from "./aba-checkout";

// The URL both the booking screen and the top-up sheet hand to Telegram's
// `openLink`. Pinned here rather than left inline at two call sites, because
// two of its properties are load-bearing and neither is visible by reading
// the string: it must be ABSOLUTE (openLink rejects a relative URL outright),
// and the reference must be encoded (it is interpolated into a query string).
// This repo's vitest runs a "node" environment with no jsdom, so the origin
// is a parameter rather than something read off `window` inside.
describe("checkoutBridgeUrl", () => {
  it("is absolute — openLink refuses a relative URL", () => {
    const url = checkoutBridgeUrl("https://app.example.com", "GSC-260916-ABCD1234");

    expect(url).toBe("https://app.example.com/pay/open?tranId=GSC-260916-ABCD1234");
    expect(() => new URL(url)).not.toThrow();
  });

  it("encodes the reference rather than pasting it into the query raw", () => {
    const url = checkoutBridgeUrl("https://app.example.com", "GSC 1&x=2");

    expect(url).toBe("https://app.example.com/pay/open?tranId=GSC%201%26x%3D2");
    expect(new URL(url).searchParams.get("tranId")).toBe("GSC 1&x=2");
  });
});
