import { describe, expect, it } from "vitest";
import { ANNOUNCEMENT_STATUS_LABEL, announcementStatus, localized, toVenueMinute } from "./announcements";
import { venueMinuteISO } from "./time";

// Venue wall clock, to the minute — what the form's date and time boxes hold.
const NOW = "2026-11-27T14:30";
const active = { isActive: true, validFrom: null, validTo: null };

describe("announcementStatus", () => {
  it("is showing when active with no dates", () => {
    expect(announcementStatus(active, NOW)).toBe("showing");
  });

  it("is off when the Active switch is off, even inside the dates", () => {
    expect(
      announcementStatus({ isActive: false, validFrom: "2026-11-01T00:00", validTo: "2026-12-31T23:59" }, NOW),
    ).toBe("off");
  });

  it("is not yet before the start minute and showing from it", () => {
    expect(announcementStatus({ ...active, validFrom: "2026-11-27T14:31" }, NOW)).toBe("not_yet");
    expect(announcementStatus({ ...active, validFrom: "2026-11-28T00:00" }, NOW)).toBe("not_yet");
    expect(announcementStatus({ ...active, validFrom: NOW }, NOW)).toBe("showing");
    expect(announcementStatus({ ...active, validFrom: "2026-11-27T09:00" }, NOW)).toBe("showing");
  });

  it("is showing through the end minute and ended the minute after", () => {
    expect(announcementStatus({ ...active, validTo: NOW }, NOW)).toBe("showing");
    expect(announcementStatus({ ...active, validTo: "2026-11-27T23:59" }, NOW)).toBe("showing");
    expect(announcementStatus({ ...active, validTo: "2026-11-27T14:29" }, NOW)).toBe("ended");
    expect(announcementStatus({ ...active, validTo: "2026-11-26T23:59" }, NOW)).toBe("ended");
  });

  it("reads the clock at the venue, not in UTC", () => {
    // 00:30 on 1 Jan in Phnom Penh is still 31 Dec in UTC.
    const now = venueMinuteISO(new Date("2026-12-31T17:30:00Z"));
    expect(now).toBe("2027-01-01T00:30");
    expect(announcementStatus({ ...active, validTo: "2026-12-31T23:59" }, now)).toBe("ended");
    expect(announcementStatus({ ...active, validFrom: "2027-01-01T00:00" }, now)).toBe("showing");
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

describe("toVenueMinute", () => {
  it("reads the venue's date and time off a saved instant", () => {
    expect(toVenueMinute(new Date("2026-11-27T02:00:00.000Z"))).toBe("2026-11-27T09:00");
    expect(toVenueMinute("2026-11-27T02:00:00.000Z")).toBe("2026-11-27T09:00");
    // 23:59 in Phnom Penh is 16:59 UTC the same day; 00:00 is 17:00 the day before.
    expect(toVenueMinute("2026-11-27T16:59:00.000Z")).toBe("2026-11-27T23:59");
    expect(toVenueMinute("2026-11-26T17:00:00.000Z")).toBe("2026-11-27T00:00");
  });

  it("is null for no date", () => {
    expect(toVenueMinute(null)).toBeNull();
    expect(toVenueMinute(undefined)).toBeNull();
  });
});
