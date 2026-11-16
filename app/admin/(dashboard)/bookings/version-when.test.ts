import { describe, expect, it } from "vitest";
import { versionWhen } from "./version-when";

describe("versionWhen", () => {
  it("ends 30 minutes after the last half-hour slot", () => {
    expect(versionWhen({ date: "2026-11-15", hours: ["17:00", "17:30"] })).toBe("Sun 15 Nov 17:00–18:00");
  });

  it("a single slot on the hour ends at half past", () => {
    expect(versionWhen({ date: "2026-11-15", hours: ["17:00"] })).toBe("Sun 15 Nov 17:00–17:30");
  });

  it("wraps past midnight", () => {
    expect(versionWhen({ date: "2026-11-15", hours: ["23:30"] })).toBe("Sun 15 Nov 23:30–00:00");
  });

  it("just the day when there are no hours, a dash when there is no date", () => {
    expect(versionWhen({ date: "2026-11-15", hours: [] })).toBe("Sun 15 Nov");
    expect(versionWhen({ date: null, hours: [] })).toBe("—");
  });
});
