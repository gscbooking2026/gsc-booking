import { describe, expect, it } from "vitest";
import { ANNOUNCEMENT_STATUS_LABEL, announcementStatus, localized, toDateISO } from "./announcements";
import { venueTodayISO } from "./time";

const TODAY = "2026-11-27";
const active = { isActive: true, validFrom: null, validTo: null };

describe("announcementStatus", () => {
  it("is showing when active with no dates", () => {
    expect(announcementStatus(active, TODAY)).toBe("showing");
  });

  it("is off when the Active switch is off, even inside the dates", () => {
    expect(
      announcementStatus({ isActive: false, validFrom: "2026-11-01", validTo: "2026-12-31" }, TODAY),
    ).toBe("off");
  });

  it("is not yet before the start date and showing on it", () => {
    expect(announcementStatus({ ...active, validFrom: "2026-11-28" }, TODAY)).toBe("not_yet");
    expect(announcementStatus({ ...active, validFrom: TODAY }, TODAY)).toBe("showing");
  });

  it("is showing through the end date and ended the day after", () => {
    expect(announcementStatus({ ...active, validTo: TODAY }, TODAY)).toBe("showing");
    expect(announcementStatus({ ...active, validTo: "2026-11-26" }, TODAY)).toBe("ended");
  });

  it("turns the day over at venue midnight, not UTC midnight", () => {
    // 00:30 on 1 Jan in Phnom Penh is still 31 Dec in UTC.
    const today = venueTodayISO(new Date("2026-12-31T17:30:00Z"));
    expect(announcementStatus({ ...active, validTo: "2026-12-31" }, today)).toBe("ended");
    expect(announcementStatus({ ...active, validFrom: "2027-01-01" }, today)).toBe("showing");
  });

  it("has a label for every status", () => {
    expect(ANNOUNCEMENT_STATUS_LABEL).toEqual({
      showing: "Active",
      not_yet: "Not yet",
      ended: "Ended",
      off: "Off",
    });
  });
});

describe("localized", () => {
  it("gives Khmer to a Khmer reader when there is some", () => {
    expect(localized({ en: "Hello", km: "សួស្តី" }, "km")).toBe("សួស្តី");
  });

  it.each([null, "", "   "])("falls back to English when Khmer is %o", (km) => {
    expect(localized({ en: "Hello", km }, "km")).toBe("Hello");
  });

  it("gives English to an English reader whatever the Khmer says", () => {
    expect(localized({ en: "Hello", km: "សួស្តី" }, "en")).toBe("Hello");
  });

  it("treats a zero-width space, which Khmer keyboards type for Space, as blank", () => {
    expect(localized({ en: "Hello", km: "\u200B" }, "km")).toBe("Hello");
    expect(localized({ en: "Hello", km: " \u200B\u200B " }, "km")).toBe("Hello");
    expect(localized({ en: "\u200B", km: null }, "en")).toBeNull();
  });

  it("is null when both are blank", () => {
    expect(localized({ en: null, km: " " }, "km")).toBeNull();
    expect(localized({ en: "", km: null }, "en")).toBeNull();
  });
});

describe("toDateISO", () => {
  it("reads the day off a date column's value", () => {
    expect(toDateISO(new Date("2026-11-27T00:00:00.000Z"))).toBe("2026-11-27");
    expect(toDateISO("2026-11-27T00:00:00.000Z")).toBe("2026-11-27");
    expect(toDateISO("2026-11-27")).toBe("2026-11-27");
  });

  it("is null for no date", () => {
    expect(toDateISO(null)).toBeNull();
    expect(toDateISO(undefined)).toBeNull();
  });
});
