import { describe, expect, it } from "vitest";
import { chainLinks } from "./booking-chain";

describe("chainLinks", () => {
  const rows = [
    { id: BigInt(303), modifiedFromId: BigInt(202) },
    { id: BigInt(202), modifiedFromId: BigInt(101) },
    { id: BigInt(101), modifiedFromId: null },
    { id: BigInt(400), modifiedFromId: null },
  ];

  it("resolves any booking of a chain to the current one", () => {
    const { currentOf } = chainLinks(rows);
    expect(currentOf("101")).toBe("303");
    expect(currentOf("202")).toBe("303");
    expect(currentOf("303")).toBe("303");
  });

  it("leaves an unchanged booking as itself", () => {
    expect(chainLinks(rows).currentOf("400")).toBe("400");
  });

  it("tells replaced bookings apart from current ones", () => {
    const { isReplaced } = chainLinks(rows);
    expect(isReplaced("101")).toBe(true);
    expect(isReplaced("303")).toBe(false);
    expect(isReplaced("400")).toBe(false);
  });
});
