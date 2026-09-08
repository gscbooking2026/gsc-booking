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

    const claims = await verifyCustomerSessionToken(token.slice(0, -1) + "x");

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
