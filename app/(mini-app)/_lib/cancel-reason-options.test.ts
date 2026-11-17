import { describe, expect, it } from "vitest";
import { CANCEL_REASONS } from "@/lib/cancel-reasons";
import { cancelReasonOptions } from "./cancel-reason-options";

describe("cancelReasonOptions", () => {
  it("keeps English values in Khmer", () => {
    const km = cancelReasonOptions("km");
    expect(km.map((o) => o.value)).toEqual([...CANCEL_REASONS]);
    km.forEach((o) => expect(o.label).not.toMatch(/[A-Za-z]/));
  });
  it("shows the values themselves in English", () =>
    expect(cancelReasonOptions("en").map((o) => o.label)).toEqual([...CANCEL_REASONS]));
});
