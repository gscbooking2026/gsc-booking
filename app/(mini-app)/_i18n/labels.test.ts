import { describe, expect, it } from "vitest";
import { paymentMethodLabel, statusLabel } from "./labels";

describe("statusLabel", () => {
  it("labels statuses by code", () => {
    expect(statusLabel("en", "cancelled")).toBe("Cancelled");
    expect(statusLabel("km", "cancelled")).not.toMatch(/[A-Za-z]/);
    expect(statusLabel("km", "weird_code")).toBe("Weird Code");
  });
  it("has Khmer for every known code", () => {
    for (const c of ["pending", "unpaid", "paid", "completed", "cancelled", "expired", "failed", "refunded"]) {
      expect(statusLabel("km", c)).not.toMatch(/[A-Za-z]/);
    }
  });
});

describe("paymentMethodLabel", () => {
  it("names methods, keeping KHQR and unknown codes", () => {
    expect(paymentMethodLabel("en", "credits")).toBe("Credit");
    expect(paymentMethodLabel("en", "cash")).toBe("Cash");
    expect(paymentMethodLabel("km", "credits")).toBe("ក្រេឌីត");
    expect(paymentMethodLabel("km", "khqr")).toBe("KHQR");
    expect(paymentMethodLabel("km", "wire")).toBe("wire");
  });
});
