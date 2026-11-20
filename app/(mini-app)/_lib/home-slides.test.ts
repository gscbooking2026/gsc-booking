import { describe, expect, it } from "vitest";
import { stepSlide } from "./home-slides";

describe("stepSlide", () => {
  it("moves forward and back, wrapping at both ends", () => {
    expect(stepSlide(0, 1, 3)).toBe(1);
    expect(stepSlide(2, 1, 3)).toBe(0);
    expect(stepSlide(0, -1, 3)).toBe(2);
  });

  it("brings an index that is past the end back into range", () => {
    expect(stepSlide(1, 0, 1)).toBe(0);
  });

  it("returns 0 when there are no slides", () => {
    expect(stepSlide(2, 1, 0)).toBe(0);
  });
});
