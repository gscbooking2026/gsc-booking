import { describe, expect, it } from "vitest";
import {
  initialModifySelection,
  mayBeReplacedError,
  isCreditShortError,
  isSameSession,
  keepModifyStart,
  modifyFreeStarts,
  modifyAction,
  modifyDays,
  modifyOutcome,
  startsTooSoon,
  withOwnSlotsFree,
} from "./modify-booking";
import type { AvailableCourt } from "./types";

const current = {
  courtTypeId: "8",
  date: "2026-11-15",
  hours: ["17:30", "17:00"],
  courtId: "5",
};

function court(id: string, marks: Record<string, boolean>): AvailableCourt {
  return {
    id,
    code: `C${id}`,
    branch: { id: "2", name: "Main" },
    courtType: { id: "8", name: "Pickleball" },
    sport: null,
    hours: Object.entries(marks).map(([hour, available]) => ({
      hour,
      durationMinutes: 30,
      fullCourtRate: "10",
      perPersonRate: null,
      available,
    })),
  };
}

describe("initialModifySelection", () => {
  it("starts from the booking's own court type, date, start, length and court", () => {
    expect(initialModifySelection(current)).toEqual({
      courtTypeId: "8",
      date: "2026-11-15",
      startTime: "17:00",
      duration: 60,
      courtId: "5",
    });
  });
});

describe("isSameSession", () => {
  const base = initialModifySelection(current);

  it("is true for the booking exactly as it stands", () => {
    expect(isSameSession(current, base)).toBe(true);
  });

  it("is false once the date, start, length or court differs", () => {
    expect(isSameSession(current, { ...base, date: "2026-11-16" })).toBe(false);
    expect(isSameSession(current, { ...base, startTime: "17:30" })).toBe(false);
    expect(isSameSession(current, { ...base, duration: 90 })).toBe(false);
    expect(isSameSession(current, { ...base, courtId: "6" })).toBe(false);
  });

  it("is false while the start or the court is unpicked", () => {
    expect(isSameSession(current, { ...base, startTime: null })).toBe(false);
    expect(isSameSession(current, { ...base, courtId: null })).toBe(false);
  });
});

describe("modifyDays", () => {
  it("is a week from today when the booking is inside it", () => {
    const days = modifyDays("2026-11-12", "2026-11-15");
    expect(days).toHaveLength(7);
    expect(days[0]).toBe("2026-11-12");
    expect(days[6]).toBe("2026-11-18");
  });

  it("stretches to reach a booking further out", () => {
    const days = modifyDays("2026-11-12", "2026-11-21");
    expect(days.at(-1)).toBe("2026-11-21");
    expect(days).toHaveLength(10);
  });
});

describe("withOwnSlotsFree", () => {
  const courts = [
    court("5", { "17:00": false, "17:30": false, "18:00": true }),
    court("6", { "17:00": false, "17:30": true }),
  ];

  it("frees the booking's own hours on its own court, so 5–6 → 5–7 fits", () => {
    const out = withOwnSlotsFree(courts, current, "2026-11-15");
    expect(out[0].hours.map((h) => h.available)).toEqual([true, true, true]);
  });

  it("leaves other courts' taken hours taken", () => {
    const out = withOwnSlotsFree(courts, current, "2026-11-15");
    expect(out[1].hours.map((h) => h.available)).toEqual([false, true]);
  });

  it("frees nothing on another date", () => {
    expect(withOwnSlotsFree(courts, current, "2026-11-16")).toBe(courts);
  });
});

describe("startsTooSoon", () => {
  // 14:00 local = 840 minutes. As on a new booking: only a passed time is refused.
  it("refuses a start that has passed", () => {
    expect(startsTooSoon("2026-11-12", "13:30", "2026-11-12", 840)).toBe(true);
  });

  it("allows the current mark and an hour away (2:00 PM -> 2:00 and 3:00 PM)", () => {
    expect(startsTooSoon("2026-11-12", "14:00", "2026-11-12", 840)).toBe(false);
    expect(startsTooSoon("2026-11-12", "15:00", "2026-11-12", 840)).toBe(false);
  });

  it("crosses midnight: at 23:00, today's 22:30 has passed, tomorrow's 00:00 has not", () => {
    expect(startsTooSoon("2026-11-12", "22:30", "2026-11-12", 1380)).toBe(true);
    expect(startsTooSoon("2026-11-13", "00:00", "2026-11-12", 1380)).toBe(false);
  });

  it("never refuses a later day's hours otherwise", () => {
    expect(startsTooSoon("2026-11-14", "06:00", "2026-11-12", 840)).toBe(false);
  });
});

describe("modifyOutcome", () => {
  it("pays the difference when the change costs more", () => {
    expect(modifyOutcome(10)).toEqual({ kind: "pay", amount: 10 });
  });

  it("gives the difference back to credit when cheaper", () => {
    expect(modifyOutcome(-8)).toEqual({ kind: "refund", amount: 8 });
  });

  it("has nothing to pay at the same price", () => {
    expect(modifyOutcome(0)).toEqual({ kind: "none" });
  });
});

describe("modifyAction", () => {
  const now = new Date("2026-11-12T08:00:00.000Z").getTime();
  const future = "2026-11-15T10:00:00.000Z";
  const past = "2026-11-01T10:00:00.000Z";

  it("shows the button with the changes left when it can be changed", () => {
    expect(
      modifyAction({ modifyBlock: null, changesLeft: 2, startsAt: future }, now),
    ).toEqual({ kind: "button", changesLeft: 2 });
  });

  it("says why for too late, the limit and a change being paid", () => {
    expect(
      modifyAction({ modifyBlock: "too_late", changesLeft: 2, startsAt: "2026-11-12T09:00:00.000Z" }, now),
    ).toEqual({ kind: "line", key: "modify.blocked.tooLate" });
    expect(
      modifyAction({ modifyBlock: "limit_reached", changesLeft: 0, startsAt: future }, now),
    ).toEqual({ kind: "line", key: "modify.blocked.limitReached" });
    expect(
      modifyAction({ modifyBlock: "change_in_progress", changesLeft: 1, startsAt: future }, now),
    ).toEqual({ kind: "line", key: "modify.blocked.inProgress" });
  });

  it("shows nothing for a booking that isn't a paid Mini App one", () => {
    expect(modifyAction({ modifyBlock: "not_paid", changesLeft: 2, startsAt: future }, now)).toBeNull();
    expect(modifyAction({ modifyBlock: "not_mini_app", changesLeft: 2, startsAt: future }, now)).toBeNull();
  });

  it("shows nothing once the session has started, whatever the block", () => {
    expect(modifyAction({ modifyBlock: "too_late", changesLeft: 2, startsAt: past }, now)).toBeNull();
    expect(modifyAction({ modifyBlock: "limit_reached", changesLeft: 0, startsAt: past }, now)).toBeNull();
  });
});

describe("isCreditShortError", () => {
  it("is the server's 422 for a balance that can't cover the change", () => {
    expect(isCreditShortError({ status: 422, message: "Not enough credits balance" })).toBe(true);
  });

  it("is not another 422, or the same text with another status", () => {
    expect(isCreditShortError({ status: 422, message: "Pick a time that hasn't passed yet." })).toBe(false);
    expect(isCreditShortError({ status: 409, message: "Not enough credits balance" })).toBe(false);
    expect(isCreditShortError(new Error("boom"))).toBe(false);
    expect(isCreditShortError(null)).toBe(false);
  });
});

describe("mayBeReplacedError", () => {
  it("is a 404 or a 409", () => {
    expect(mayBeReplacedError({ status: 404 })).toBe(true);
    expect(mayBeReplacedError({ status: 409 })).toBe(true);
    expect(mayBeReplacedError({ status: 422 })).toBe(false);
    expect(mayBeReplacedError(new Error("offline"))).toBe(false);
  });
});

/** Half-hour marks from 15:00 to 21:30, all free except `taken`. */
function dayCells(id: string, taken: string[] = []): AvailableCourt {
  const marks: Record<string, boolean> = {};
  for (let m = 15 * 60; m <= 21 * 60 + 30; m += 30) {
    const hhmm = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    marks[hhmm] = !taken.includes(hhmm);
  }
  return court(id, marks);
}

describe("modifyFreeStarts", () => {
  const own = { courtId: "c1", date: "2026-12-10", hours: ["17:00", "17:30"] };

  it("counts the booking's own hours as free (5–6 PM → 5–7 PM)", () => {
    const c1 = dayCells("c1", ["17:00", "17:30"]);
    expect(modifyFreeStarts(c1, own, "2026-12-10", 120, "2026-12-05", 0).has("17:00")).toBe(true);
  });

  it("does not free hours someone else holds on another court", () => {
    const c2 = dayCells("c2", ["17:00", "17:30"]);
    expect(modifyFreeStarts(c2, own, "2026-12-10", 120, "2026-12-05", 0).has("17:00")).toBe(false);
  });

  it("hides starts that have already passed today", () => {
    const c1 = dayCells("c1");
    const starts = modifyFreeStarts(c1, own, "2026-12-05", 60, "2026-12-05", 18 * 60);
    expect(starts.has("17:30")).toBe(false);
    expect(starts.has("18:00")).toBe(true);
  });

  it("is empty with no court picked", () => {
    expect(modifyFreeStarts(null, own, "2026-12-10", 60, "2026-12-05", 0).size).toBe(0);
  });
});

describe("keepModifyStart", () => {
  it("keeps a start that is still free", () => {
    expect(keepModifyStart("17:00", new Set(["17:00"]))).toBe("17:00");
  });

  it("clears a start that no longer fits", () => {
    expect(keepModifyStart("20:30", new Set(["17:00"]))).toBeNull();
  });

  it("stays null with no start", () => {
    expect(keepModifyStart(null, new Set())).toBeNull();
  });
});
