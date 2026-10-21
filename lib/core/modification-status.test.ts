import { describe, expect, it } from "vitest";
import { doneModificationStatus, isDoneModification } from "./modification-status";

describe("doneModificationStatus", () => {
  it("names a change by which way its money moved", () => {
    expect(doneModificationStatus(18)).toBe("paid");
    expect(doneModificationStatus(-9)).toBe("refunded");
    expect(doneModificationStatus(0)).toBe("modified");
  });
});

describe("isDoneModification", () => {
  it("counts all three as gone through, nothing else", () => {
    expect(isDoneModification("paid")).toBe(true);
    expect(isDoneModification("refunded")).toBe(true);
    expect(isDoneModification("modified")).toBe(true);
    expect(isDoneModification("pending")).toBe(false);
    expect(isDoneModification("credited")).toBe(false);
    expect(isDoneModification("failed")).toBe(false);
    expect(isDoneModification("applied")).toBe(false);
  });
});
