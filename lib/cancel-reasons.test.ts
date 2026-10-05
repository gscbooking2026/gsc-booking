import { describe, expect, it } from "vitest";
import { CANCEL_NOTE_MAX_LENGTH, cancelBodySchema } from "./cancel-reasons";

describe("cancelBodySchema", () => {
  it("takes a reason from the list with a note, trimmed", () => {
    expect(
      cancelBodySchema.parse({ reason: "Weather or health", note: "  rain  " }),
    ).toEqual({ reason: "Weather or health", note: "rain" });
  });

  it("requires a note for every reason", () => {
    expect(
      cancelBodySchema.safeParse({ reason: "Plans changed" }).success,
    ).toBe(false);
    expect(
      cancelBodySchema.safeParse({ reason: "Plans changed", note: "   " })
        .success,
    ).toBe(false);
    expect(cancelBodySchema.safeParse({ reason: "Other" }).success).toBe(false);
  });

  it("refuses a reason that isn't on the list", () => {
    expect(
      cancelBodySchema.safeParse({ reason: "Other: Testing", note: "x" })
        .success,
    ).toBe(false);
    expect(cancelBodySchema.safeParse({ note: "x" }).success).toBe(false);
  });

  it("refuses a note over the limit", () => {
    const note = "x".repeat(CANCEL_NOTE_MAX_LENGTH + 1);
    expect(
      cancelBodySchema.safeParse({ reason: "Plans changed", note }).success,
    ).toBe(false);
  });
});
