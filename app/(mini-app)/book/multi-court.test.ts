import { describe, expect, it } from "vitest";
import type { AvailableCourt, AvailableHour } from "../_lib/types";
import {
  courtSessionTotal,
  freeStartMarks,
  fromPrice,
  lowestHourlyRate,
  pickedCourtIds,
} from "./multi-court";

// The API's `fullCourtRate` is the price of one 30-minute cell (live-courts.ts
// halves the hourly rate), so $12/h is "6" and $15/h is "7.5".
function cells(taken: string[] = []): AvailableHour[] {
  const marks = ["17:00", "17:30", "18:00", "18:30", "19:00", "19:30"];
  return marks.map((hour) => ({
    hour,
    durationMinutes: 30,
    fullCourtRate: hour < "18:00" ? "6" : "7.5",
    perPersonRate: null,
    available: !taken.includes(hour),
  }));
}

function court(id: string, hours: AvailableHour[]): AvailableCourt {
  return {
    id,
    code: `Badminton ${id}`,
    branch: { id: "1", name: "Grand Sports Center" },
    courtType: { id: "1", name: "Badminton" },
    sport: null,
    hours,
  };
}

// Court 1: free 17:00–20:00. Court 2: free 17:00–18:30, its 19:00 block taken.
const c1 = court("1", cells());
const c2 = court("2", cells(["19:00", "19:30"]));

describe("freeStartMarks", () => {
  it("keeps a start whose whole block is free on every court", () => {
    expect(freeStartMarks([c1, c2], 120).has("17:00")).toBe(true);
  });

  it("drops a start whose block runs into a taken cell on any court", () => {
    expect(freeStartMarks([c1, c2], 120).has("18:00")).toBe(false);
  });

  it("with one court, only that court's cells count", () => {
    expect(freeStartMarks([c1], 120).has("18:00")).toBe(true);
  });

  it("a start valid for [c1] is gone once c2 is added (the wizard clears it)", () => {
    const start = "18:00";
    expect(freeStartMarks([c1], 120).has(start)).toBe(true);
    expect(freeStartMarks([c1, c2], 120).has(start)).toBe(false);
  });

  it("never starts a block that runs past the last cell", () => {
    expect(freeStartMarks([c1], 120).has("18:30")).toBe(false);
  });

  it("is empty with no courts", () => {
    expect(freeStartMarks([], 60).size).toBe(0);
  });
});

describe("fromPrice", () => {
  it("is the lowest hourly rate × hours × courts", () => {
    expect(fromPrice([c1, c2], 120, 2)).toBe(48);
  });

  it("is null with no courts", () => {
    expect(fromPrice([], 120, 1)).toBeNull();
  });
});

describe("lowestHourlyRate", () => {
  it("is the court's cheapest cell, per hour", () => {
    expect(lowestHourlyRate([c1])).toBe(12);
  });

  it("is null when no cell has a full-court rate", () => {
    const unpriced = court(
      "3",
      cells().map((h) => ({ ...h, fullCourtRate: null })),
    );
    expect(lowestHourlyRate([unpriced])).toBeNull();
  });
});

describe("courtSessionTotal", () => {
  it("sums the cells of the session", () => {
    expect(courtSessionTotal(c1, "17:00", 120)).toBe(27);
  });
});

describe("pickedCourtIds", () => {
  it("keeps the picked ids still on screen, in court order", () => {
    expect(pickedCourtIds([c1, c2], ["2", "1"])).toEqual(["1", "2"]);
  });

  it("drops a picked id whose court is gone (maintenance)", () => {
    expect(pickedCourtIds([c1], ["1", "2"])).toEqual(["1"]);
  });
});
