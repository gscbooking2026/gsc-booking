import { describe, it, expect } from "vitest";

import { formatCurrency, formatSignedCurrency } from "@/lib/format";

// `formatCurrency` went from a hand-rolled `$${n.toFixed(2)}` to
// `Intl.NumberFormat`, to get the thousands separator. Every admin money
// display and the whole customer booking flow render through it, so the
// things that must not have moved are pinned here: the sub-$1,000 output
// (byte-identical to the old implementation, which is nearly every figure in
// the product), the em-dash for nothing, and Prisma's trimmed decimal
// strings — money is NUMERIC(8,2) and arrives over the wire as "45.5", never
// "45.50", which is the reason this helper exists at all.
describe("formatCurrency", () => {
  it("is byte-identical to the old hand-rolled format below $1,000", () => {
    expect(formatCurrency(0)).toBe("$0.00");
    expect(formatCurrency(0.01)).toBe("$0.01");
    expect(formatCurrency(9)).toBe("$9.00");
    expect(formatCurrency(24.5)).toBe("$24.50");
    expect(formatCurrency(999.99)).toBe("$999.99");
  });

  it("groups thousands, which is the whole point of the change", () => {
    expect(formatCurrency(1000)).toBe("$1,000.00");
    expect(formatCurrency(12345.67)).toBe("$12,345.67");
  });

  it("renders Prisma's trimmed decimal strings at full precision", () => {
    // "45.5" and "12" are what NUMERIC(8,2) actually serializes to.
    expect(formatCurrency("45.5")).toBe("$45.50");
    expect(formatCurrency("12")).toBe("$12.00");
  });

  it("returns an em dash rather than $NaN for nothing", () => {
    expect(formatCurrency(null)).toBe("—");
    expect(formatCurrency(undefined)).toBe("—");
    expect(formatCurrency("abc")).toBe("—");
  });

  it("treats an empty string as zero, not as nothing", () => {
    // Pinning existing behaviour, not endorsing it: `Number("")` is 0 and the
    // guard only catches null/undefined, so an empty field renders as a real
    // $0.00 rather than the em dash. Predates the Intl change. If a blank
    // ever needs to read as "no value", the guard is the thing to widen —
    // this test is here so that change is deliberate rather than a surprise.
    expect(formatCurrency("")).toBe("$0.00");
  });
});

describe("formatSignedCurrency", () => {
  it("puts the sign outside the symbol, not inside it", () => {
    // "-$45.50", never "$-45.50" — the ledger reads as a column of signed
    // amounts, and Intl's own negative form would put the minus inside.
    expect(formatSignedCurrency(-45.5)).toBe("-$45.50");
    expect(formatSignedCurrency(-1234.5)).toBe("-$1,234.50");
    expect(formatSignedCurrency(10)).toBe("+$10.00");
  });

  it("gives zero no sign at all", () => {
    expect(formatSignedCurrency(0)).toBe("$0.00");
  });
});
