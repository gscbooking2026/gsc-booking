import { describe, expect, it } from "vitest";
import { createTranslator, placeholdersOf, richParts } from "./translate";

const t = createTranslator({
  en: {
    a: {
      hi: "Hello {name}",
      hours: { one: "{count} hour", other: "{count} hours" },
      onlyEn: "Only English",
      title: { before: "My", accent: "Bookings", after: "" },
    },
  },
  km: {
    a: {
      hi: "សួស្តី {name}",
      hours: { other: "{count} ម៉ោង" },
      title: { before: "", accent: "ការកក់", after: "របស់ខ្ញុំ" },
    },
  },
});

describe("translate", () => {
  it("looks up and interpolates", () =>
    expect(t.translate("km", "a.hi", { name: "Dara" })).toBe("សួស្តី Dara"));
  it("picks English singular and plural by count", () => {
    expect(t.translate("en", "a.hours", { count: 1 })).toBe("1 hour");
    expect(t.translate("en", "a.hours", { count: 2 })).toBe("2 hours");
  });
  it("uses Khmer `other` for any count", () =>
    expect(t.translate("km", "a.hours", { count: 1 })).toBe("1 ម៉ោង"));
  it("falls back to English when Khmer is missing", () =>
    expect(t.translate("km", "a.onlyEn")).toBe("Only English"));
  it("returns the key when English is missing too", () =>
    expect(t.translate("km", "a.nope" as never)).toBe("a.nope"));
  it("leaves an unfilled placeholder as written", () =>
    expect(t.translate("en", "a.hi")).toBe("Hello {name}"));
  it("returns heading parts per language", () => {
    expect(t.headingOf("en", "a.title")).toEqual({ before: "My", accent: "Bookings", after: "" });
    expect(t.headingOf("km", "a.title")).toEqual({ before: "", accent: "ការកក់", after: "របស់ខ្ញុំ" });
  });
  it("uses the key as the heading when it is missing in both Khmer and English", () =>
    expect(t.headingOf("km", "a.nope" as never)).toEqual({ before: "", accent: "a.nope", after: "" }));
  it("splits a template around rich slots", () =>
    expect(richParts("+{amount} in credits", { amount: "<b>" })).toEqual(["+", "<b>", " in credits"]));
  it("keeps placeholders without a slot literal", () =>
    expect(richParts("{a} of {b}", { a: 1 })).toEqual([1, " of {b}"]));
  it("lists placeholders", () =>
    expect(placeholdersOf("{b} and {a} and {b}")).toEqual(["a", "b"]));
});
