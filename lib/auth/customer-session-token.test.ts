import { afterEach, describe, expect, it } from "vitest";
import {
  signCustomerSessionToken,
  verifyCustomerSessionToken,
} from "./customer-session-token";

const ORIGINAL_SECRET = process.env.CUSTOMER_SESSION_SECRET;

afterEach(() => {
  process.env.CUSTOMER_SESSION_SECRET = ORIGINAL_SECRET;
});

describe("signCustomerSessionToken / verifyCustomerSessionToken", () => {
  it("round-trips the claims through a signed token", async () => {
    process.env.CUSTOMER_SESSION_SECRET = "test-secret-a";
    const token = await signCustomerSessionToken({
      customerId: "42",
      telegramId: "999",
    });

    const claims = await verifyCustomerSessionToken(token);

    expect(claims).toEqual({ customerId: "42", telegramId: "999" });
  });

  it("rejects a token signed with a different secret", async () => {
    process.env.CUSTOMER_SESSION_SECRET = "test-secret-a";
    const token = await signCustomerSessionToken({
      customerId: "42",
      telegramId: "999",
    });

    process.env.CUSTOMER_SESSION_SECRET = "test-secret-b";
    const claims = await verifyCustomerSessionToken(token);

    expect(claims).toBeNull();
  });

  it("rejects a tampered token", async () => {
    process.env.CUSTOMER_SESSION_SECRET = "test-secret-a";
    const token = await signCustomerSessionToken({
      customerId: "42",
      telegramId: "999",
    });

    // Tampered at the FRONT of the signature, not the end. An HS256 signature is
    // 32 bytes, which base64url-encodes to 43 characters — and that last
    // character carries only 4 significant bits plus 2 padding bits the decoder
    // throws away. So the previous `token.slice(0, -1) + "x"` decoded to the
    // very same 32 bytes whenever the original last character was "w" ("w" and
    // "x" share their top 4 bits), the signature verified, and this test failed
    // about 1 run in 16. The first signature character carries all 6 of its
    // bits, so swapping it always changes what the verifier reads.
    const [header, payload, signature] = token.split(".");
    const tampered = `${header}.${payload}.${
      (signature[0] === "A" ? "B" : "A") + signature.slice(1)
    }`;
    expect(tampered).not.toBe(token);

    const claims = await verifyCustomerSessionToken(tampered);

    expect(claims).toBeNull();
  });

  it("rejects an expired token", async () => {
    process.env.CUSTOMER_SESSION_SECRET = "test-secret-a";
    const token = await signCustomerSessionToken(
      { customerId: "42", telegramId: "999" },
      { expiresAtSeconds: Math.floor(Date.now() / 1000) - 10 },
    );

    const claims = await verifyCustomerSessionToken(token);

    expect(claims).toBeNull();
  });

  it("rejects garbage input", async () => {
    process.env.CUSTOMER_SESSION_SECRET = "test-secret-a";

    const claims = await verifyCustomerSessionToken("not-a-jwt");

    expect(claims).toBeNull();
  });
});
