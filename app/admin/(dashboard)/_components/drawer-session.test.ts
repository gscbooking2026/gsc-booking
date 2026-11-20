import { describe, expect, it } from "vitest";
import { createDrawerSession } from "./drawer-session";

describe("createDrawerSession", () => {
  it("runs an update from the drawer that is still open", () => {
    const session = createDrawerSession();
    const opened = session.open();
    let ran = false;
    session.guard(opened, () => (ran = true));
    expect(ran).toBe(true);
  });

  it("drops an upload that finishes after the drawer was reopened for another branch", () => {
    const session = createDrawerSession();
    const branchA = session.open();
    session.open(); // staff discard A and open branch B
    let landed = false;
    session.guard(branchA, () => (landed = true));
    expect(landed).toBe(false);
  });
});
