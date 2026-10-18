import { describe, expect, it } from "vitest";
import { CANCEL_NOTE_MAX_LENGTH, cancelBodySchema } from "./cancel-reasons";

describe("cancelBodySchema", () => {
  it("takes a reason from the list with a note, trimmed", () => {
    expect(
      cancelBodySchema.parse({ reason: "Weather or health", note: "  rain  " }),
    ).toEqual({ reason: "Weather or health", note: "rain" });
  });

  it("takes a reason with no note — the note is optional (2026-10-07)", () => {
    expect(cancelBodySchema.parse({ reason: "Plans changed" })).toEqual({
      reason: "Plans changed",
      note: null,
    });
    expect(
      cancelBodySchema.parse({ reason: "Other", note: "   " }),
    ).toEqual({ reason: "Other", note: null });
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
