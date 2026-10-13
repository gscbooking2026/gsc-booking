import { describe, expect, it } from "vitest";
import {
  DATE_RANGE_PRESETS,
  formatDateRange,
  matchingPreset,
  pickDay,
  presetRange,
} from "./date-range";

describe("presetRange", () => {
  const today = "2026-10-13";

  it.each([
    ["today", "2026-10-13", "2026-10-13"],
    ["yesterday", "2026-10-12", "2026-10-12"],
    ["last7", "2026-10-07", "2026-10-13"],
    ["last30", "2026-09-14", "2026-10-13"],
    ["thisMonth", "2026-10-01", "2026-10-13"],
    ["lastMonth", "2026-09-01", "2026-09-30"],
  ] as const)("%s", (key, from, to) => {
    expect(presetRange(key, today)).toEqual({ from, to });
  });

  it("handles month and year edges", () => {
    expect(presetRange("lastMonth", "2026-01-05")).toEqual({
      from: "2025-12-01",
      to: "2025-12-31",
    });
    expect(presetRange("lastMonth", "2024-03-01")).toEqual({
      from: "2024-02-01",
      to: "2024-02-29",
    });
    expect(presetRange("yesterday", "2026-01-01")).toEqual({
      from: "2025-12-31",
      to: "2025-12-31",
    });
  });

  it("every preset is matched back to itself", () => {
    for (const p of DATE_RANGE_PRESETS) {
      expect(matchingPreset(presetRange(p.key, "2026-10-13"), "2026-10-13")).toBe(p.key);
    }
    expect(matchingPreset({ from: "2026-10-02", to: "2026-10-09" }, "2026-10-13")).toBeNull();
    expect(matchingPreset({ from: "", to: "" }, "2026-10-13")).toBeNull();
  });
});

describe("formatDateRange", () => {
  it.each([
    [{ from: "", to: "" }, ""],
    [{ from: "2026-10-13", to: "2026-10-13" }, "Oct 13, 2026"],
    [{ from: "2026-10-01", to: "2026-10-13" }, "Oct 1 – 13, 2026"],
    [{ from: "2026-09-28", to: "2026-10-13" }, "Sep 28 – Oct 13, 2026"],
    [{ from: "2025-12-28", to: "2026-01-03" }, "Dec 28, 2025 – Jan 3, 2026"],
  ])("%o → %s", (value, text) => {
    expect(formatDateRange(value)).toBe(text);
  });
});

describe("pickDay", () => {
  it("first click starts, second click finishes", () => {
    const a = pickDay({ from: "", to: "" }, "2026-10-05");
    expect(a).toEqual({ draft: { from: "2026-10-05", to: "" }, done: false });
    expect(pickDay(a.draft, "2026-10-09")).toEqual({
      draft: { from: "2026-10-05", to: "2026-10-09" },
      done: true,
    });
  });

  it("an end before the start becomes the start", () => {
    expect(pickDay({ from: "2026-10-09", to: "" }, "2026-10-05").draft).toEqual({
      from: "2026-10-05",
      to: "2026-10-09",
    });
  });

  it("clicking the start again picks that single day", () => {
    expect(pickDay({ from: "2026-10-09", to: "" }, "2026-10-09")).toEqual({
      draft: { from: "2026-10-09", to: "2026-10-09" },
      done: true,
    });
  });

  it("a click on a finished range starts a new one", () => {
    expect(pickDay({ from: "2026-10-01", to: "2026-10-13" }, "2026-10-20")).toEqual({
      draft: { from: "2026-10-20", to: "" },
      done: false,
    });
  });
});
