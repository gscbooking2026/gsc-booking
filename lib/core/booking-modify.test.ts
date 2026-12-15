import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { hhmmToDate } from "@/lib/time";

const { db, tx, debitMock, refundMock, paymentsMock } = vi.hoisted(() => {
  // The transaction client modifyCustomerBooking writes through. Every write
  // must land here (never on the top-level `db`), so a thrown error inside the
  // callback is a real rollback in production.
  const tx = {
    booking: { create: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn(), count: vi.fn() },
    bookingSlot: { deleteMany: vi.fn(), createMany: vi.fn(), findMany: vi.fn() },
    couponRedemption: { updateMany: vi.fn(), create: vi.fn() },
  };
  return {
    // The KHQR path's two calls into payments.ts — the checkout itself and
    // releasing the hold when it can't be opened.
    paymentsMock: { createBookingPayment: vi.fn(), releaseBookingHold: vi.fn() },
    tx,
    db: {
      booking: { findFirst: vi.fn(), count: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
      court: { findUnique: vi.fn() },
      addOn: { findMany: vi.fn() },
      courtSlot: { findFirst: vi.fn() },
      courtSlotBlock: { findFirst: vi.fn() },
      bookingSlot: { findFirst: vi.fn() },
      customer: { findUniqueOrThrow: vi.fn() },
      $transaction: vi.fn<(cb: (t: unknown) => unknown, opts?: unknown) => Promise<unknown>>(
        async (cb) => cb(tx),
      ),
    },
    debitMock: vi.fn(),
    refundMock: vi.fn(),
  };
});
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/core/customers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/core/customers")>();
  return { ...actual, debitCustomerCreditTx: debitMock, refundCustomerCreditTx: refundMock };
});
vi.mock("@/lib/core/payments", () => paymentsMock);

import {
  modifyBlockFor,
  modifyCustomerBooking,
  finalizeModificationTx,
  settleModificationTx,
  quoteBookingModification,
  MAX_BOOKING_MODIFICATIONS,
} from "./booking-modify";
import { BOOKING_TRANSACTION_OPTIONS } from "./bookings";
import { InsufficientCreditError } from "./customers";

const NOW = new Date("2026-11-10T00:00:00Z");
const paid = {
  status: "paid",
  source: "mini_app",
  modifiedCount: 0,
  startsAt: null as Date | null,
  hasOpenAttempt: false,
};

describe("modifyBlockFor", () => {
  const start = new Date("2026-11-15T10:00:00Z");
  it("allows exactly 2h before", () =>
    expect(modifyBlockFor({ ...paid, startsAt: start }, new Date("2026-11-15T08:00:00Z"))).toBeNull());
  it("blocks 2h minus 1 minute", () =>
    expect(modifyBlockFor({ ...paid, startsAt: start }, new Date("2026-11-15T08:01:00Z"))).toBe("too_late"));
  it("blocks the 3rd change", () =>
    expect(modifyBlockFor({ ...paid, modifiedCount: MAX_BOOKING_MODIFICATIONS }, NOW)).toBe("limit_reached"));
  it("blocks unpaid", () => expect(modifyBlockFor({ ...paid, status: "unpaid" }, NOW)).toBe("not_paid"));
  it("blocks a non Mini App booking", () =>
    expect(modifyBlockFor({ ...paid, source: "walk_in" }, NOW)).toBe("not_mini_app"));
  it("blocks a booking with an open KHQR attempt", () =>
    expect(modifyBlockFor({ ...paid, hasOpenAttempt: true }, NOW)).toBe("change_in_progress"));
});

describe("quoteBookingModification", () => {
  const INPUT = {
    courtId: "2",
    date: "2026-11-15",
    hours: ["18:00", "18:30"], // one hour
    pricingMode: "full_court" as const,
    peopleCount: 1,
  };

  function mockBooking(over: Record<string, unknown> = {}) {
    db.booking.findFirst.mockResolvedValue({
      id: BigInt(10),
      customerId: BigInt(7),
      branchId: BigInt(1),
      status: "paid",
      source: "mini_app",
      referenceBookingId: null,
      modifiedCount: 0,
      modifications: [],
      total: 15,
      coupon: null,
      court: { courtTypeId: BigInt(1) },
      bookingSlots: [
        { slotDate: new Date("2026-11-20T00:00:00Z"), hour: hhmmToDate("17:00") },
      ],
      ...over,
    });
  }
  function mockRate(rate: number) {
    db.courtSlot.findFirst.mockResolvedValue({
      id: BigInt(50),
      weekdayFullCourtRate: rate,
      weekdayPerPersonRate: rate,
      weekendFullCourtRate: rate,
      weekendPerPersonRate: rate,
      holidayFullCourtRate: rate,
      holidayPerPersonRate: rate,
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
    mockBooking();
    mockRate(30);
    db.booking.count.mockResolvedValue(0);
    db.court.findUnique.mockResolvedValue({
      id: BigInt(2), courtTypeId: BigInt(1), branchId: BigInt(1), status: "active", isActive: true, deletedAt: null,
    });
    db.courtSlotBlock.findFirst.mockResolvedValue(null);
    db.bookingSlot.findFirst.mockResolvedValue(null);
    db.customer.findUniqueOrThrow.mockResolvedValue({ creditBalance: 100 });
  });
  afterEach(() => vi.useRealTimers());

  const fixed5 = { discountType: "fixed", discountValue: 5, redeemCode: "FIVE" };

  it("fixed $5 voucher: $30 session on a $15 booking -> newTotal 25, due 10", async () => {
    mockBooking({ total: 15, discountTotal: 5, couponId: BigInt(3), coupon: fixed5 });
    const q = await quoteBookingModification(BigInt(10), BigInt(7), INPUT);
    expect(q).toMatchObject({
      subTotal: 30, discount: 5, newTotal: 25, oldTotal: 15, due: 10,
      promoCode: "FIVE", creditBalance: 100, creditCovers: true, changesLeft: 2,
    });
  });

  it("percent 10% recalculated: subtotal 40 -> discount 4", async () => {
    mockRate(40);
    mockBooking({ total: 30, coupon: { discountType: "percent", discountValue: 10, redeemCode: "TEN" } });
    const q = await quoteBookingModification(BigInt(10), BigInt(7), INPUT);
    expect(q.subTotal).toBe(40);
    expect(q.discount).toBe(4);
    expect(q.newTotal).toBe(36);
    expect(q.due).toBe(6);
  });

  it("reapplies an expired/paused/used-up voucher (no eligibility check)", async () => {
    mockBooking({
      discountTotal: 5,
      coupon: { ...fixed5, status: "paused", isActive: false, validTo: new Date("2020-01-01") },
    });
    const q = await quoteBookingModification(BigInt(10), BigInt(7), INPUT);
    expect(q.discount).toBe(5);
    expect(q.promoCode).toBe("FIVE");
  });

  // Final review fix #3 (reverses the Task 3 ruling): fixed keeps the amount
  // the booking was given — its stored discount — not the coupon's value now.
  it("coupon value edited after booking -> fixed discount unchanged", async () => {
    mockBooking({ total: 15, discountTotal: 5, coupon: { ...fixed5, discountValue: 8 } });
    const q = await quoteBookingModification(BigInt(10), BigInt(7), INPUT);
    expect(q).toMatchObject({ subTotal: 30, discount: 5, newTotal: 25, due: 10 });
  });

  it("fixed: the old discount is capped at a smaller new subtotal", async () => {
    mockRate(4); // one hour at $4 -> subtotal 4
    mockBooking({ total: 15, discountTotal: 5, coupon: fixed5 });
    const q = await quoteBookingModification(BigInt(10), BigInt(7), INPUT);
    expect(q).toMatchObject({ subTotal: 4, discount: 4, newTotal: 0, due: -15 });
  });

  it("percent: re-worked at the coupon's current rate, not the old discount", async () => {
    mockRate(40);
    mockBooking({
      total: 27,
      discountTotal: 3,
      coupon: { discountType: "percent", discountValue: 20, redeemCode: "TWENTY" },
    });
    const q = await quoteBookingModification(BigInt(10), BigInt(7), INPUT);
    expect(q).toMatchObject({ subTotal: 40, discount: 8, newTotal: 32, due: 5 });
  });

  it("refuses a change to the very same session -> 422", async () => {
    mockBooking({
      courtId: BigInt(2),
      peopleCount: 1,
      bookingSlots: [
        { slotDate: new Date("2026-11-15T00:00:00Z"), hour: hhmmToDate("18:00") },
        { slotDate: new Date("2026-11-15T00:00:00Z"), hour: hhmmToDate("18:30") },
      ],
    });
    // Hours sent out of order still match.
    await expect(
      quoteBookingModification(BigInt(10), BigInt(7), { ...INPUT, hours: ["18:30", "18:00"] }),
    ).rejects.toMatchObject({ status: 422, message: "Pick a different time or court." });
    // Any one difference is a real change.
    await expect(
      quoteBookingModification(BigInt(10), BigInt(7), { ...INPUT, peopleCount: 2 }),
    ).resolves.toBeTruthy();
    await expect(
      quoteBookingModification(BigInt(10), BigInt(7), { ...INPUT, hours: ["18:00"] }),
    ).resolves.toBeTruthy();
    await expect(
      quoteBookingModification(BigInt(10), BigInt(7), { ...INPUT, date: "2026-11-16" }),
    ).resolves.toBeTruthy();
    mockBooking({
      courtId: BigInt(5),
      peopleCount: 1,
      bookingSlots: [
        { slotDate: new Date("2026-11-15T00:00:00Z"), hour: hhmmToDate("18:00") },
        { slotDate: new Date("2026-11-15T00:00:00Z"), hour: hhmmToDate("18:30") },
      ],
    });
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).resolves.toBeTruthy();
  });

  describe("add-ons (2026-11-21)", () => {
    const SAME_SESSION = {
      courtId: BigInt(2),
      peopleCount: 1,
      bookingSlots: [
        { slotDate: new Date("2026-11-15T00:00:00Z"), hour: hhmmToDate("18:00") },
        { slotDate: new Date("2026-11-15T00:00:00Z"), hour: hhmmToDate("18:30") },
      ],
    };
    const bookedCoach = {
      addOnId: BigInt(5),
      name: "Coach",
      price: 10,
      quantity: 1,
      amount: 10,
      couponApplicable: true,
      priceUnit: "hour",
      hours: 1,
    };
    const offered = (rows: Record<string, unknown>[]) =>
      db.addOn.findMany.mockResolvedValue(
        rows.map((r) => ({ uuid: "u", couponApplicable: true, priceUnit: "booking", image: null, ...r })),
      );

    it("an add-on-only change on the same session is a change", async () => {
      mockBooking({ ...SAME_SESSION, bookingAddOns: [] });
      offered([{ id: BigInt(6), name: "Towel", price: 2 }]);
      const q = await quoteBookingModification(BigInt(10), BigInt(7), {
        ...INPUT,
        addOns: [{ addOnId: "6", quantity: 2 }],
      });
      expect(q.addOns).toEqual([
        { name: "Towel", quantity: 2, amount: 4, priceUnit: "booking", hours: null },
      ]);
      expect(q.newTotal).toBe(34);
    });

    it("same session with the same add-ons is still refused", async () => {
      mockBooking({ ...SAME_SESSION, bookingAddOns: [bookedCoach] });
      offered([{ id: BigInt(5), name: "Coach", price: 12, priceUnit: "hour" }]);
      await expect(
        quoteBookingModification(BigInt(10), BigInt(7), {
          ...INPUT,
          addOns: [{ addOnId: "5", quantity: 1 }],
        }),
      ).rejects.toMatchObject({ status: 422, message: "Pick a different time or court." });
    });

    it("a booked add-on keeps its booked price when its quantity changes", async () => {
      mockBooking({ bookingAddOns: [bookedCoach] });
      offered([{ id: BigInt(5), name: "Coach", price: 12, priceUnit: "hour" }]);
      const q = await quoteBookingModification(BigInt(10), BigInt(7), {
        ...INPUT,
        addOns: [{ addOnId: "5", quantity: 2 }],
      });
      expect(q.addOns).toEqual([
        { name: "Coach", quantity: 2, amount: 20, priceUnit: "hour", hours: 1 },
      ]);
    });

    it("removing every add-on drops them from the total", async () => {
      mockBooking({ bookingAddOns: [bookedCoach] });
      offered([]);
      const q = await quoteBookingModification(BigInt(10), BigInt(7), { ...INPUT, addOns: [] });
      expect(q.addOns).toEqual([]);
      expect(q.newTotal).toBe(30);
    });

    it("one no longer offered can be kept but not raised", async () => {
      mockBooking({ bookingAddOns: [bookedCoach] });
      offered([]);
      await expect(
        quoteBookingModification(BigInt(10), BigInt(7), {
          ...INPUT,
          addOns: [{ addOnId: "5", quantity: 1 }],
        }),
      ).resolves.toBeTruthy();
      await expect(
        quoteBookingModification(BigInt(10), BigInt(7), {
          ...INPUT,
          addOns: [{ addOnId: "5", quantity: 2 }],
        }),
      ).rejects.toMatchObject({ status: 422 });
    });

    it("an add-on the branch doesn't offer is refused", async () => {
      mockBooking({ bookingAddOns: [] });
      offered([]);
      await expect(
        quoteBookingModification(BigInt(10), BigInt(7), {
          ...INPUT,
          addOns: [{ addOnId: "9", quantity: 1 }],
        }),
      ).rejects.toMatchObject({ status: 422 });
    });
  });

  it("no voucher: discount 0, promoCode null", async () => {
    const q = await quoteBookingModification(BigInt(10), BigInt(7), INPUT);
    expect(q).toMatchObject({ discount: 0, promoCode: null, newTotal: 30 });
  });

  it("cheaper: due is negative (-8)", async () => {
    mockRate(14);
    mockBooking({ total: 22 });
    const q = await quoteBookingModification(BigInt(10), BigInt(7), INPUT);
    expect(q.newTotal).toBe(14);
    expect(q.due).toBe(-8);
    expect(q.creditCovers).toBe(true);
  });

  it("refuses another branch's court -> 422", async () => {
    db.court.findUnique.mockResolvedValue({
      id: BigInt(2), courtTypeId: BigInt(1), branchId: BigInt(9), status: "active", isActive: true, deletedAt: null,
    });
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).rejects.toMatchObject({
      status: 422, message: "The branch can't be changed.",
    });
  });

  it("refuses a court of another court type -> 422", async () => {
    db.court.findUnique.mockResolvedValue({
      id: BigInt(2), courtTypeId: BigInt(4), branchId: BigInt(1), status: "active", isActive: true, deletedAt: null,
    });
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).rejects.toMatchObject({
      status: 422, message: "The court type can't be changed.",
    });
  });

  it("allows a new start under 2h away (only a passed time is refused)", async () => {
    vi.setSystemTime(new Date("2026-11-15T10:00:00Z")); // 17:00 Phnom Penh; start 18:00
    mockBooking({
      bookingSlots: [{ slotDate: new Date("2026-11-20T00:00:00Z"), hour: hhmmToDate("17:00") }],
    });
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).resolves.toBeDefined();
  });

  it("refuses a new start that has passed -> 422", async () => {
    vi.setSystemTime(new Date("2026-11-15T11:01:00Z")); // 18:01 Phnom Penh; start 18:00
    mockBooking({
      bookingSlots: [{ slotDate: new Date("2026-11-20T00:00:00Z"), hour: hhmmToDate("17:00") }],
    });
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).rejects.toMatchObject({
      status: 422, message: "Pick a time that hasn't passed yet.",
    });
  });

  it("allows a new start exactly 2h away", async () => {
    vi.setSystemTime(new Date("2026-11-15T09:00:00Z")); // 16:00 PP
    mockBooking({
      bookingSlots: [{ slotDate: new Date("2026-11-20T00:00:00Z"), hour: hhmmToDate("17:00") }],
    });
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).resolves.toBeTruthy();
  });

  it("checks availability only against other bookings' slots", async () => {
    await quoteBookingModification(BigInt(10), BigInt(7), INPUT);
    expect(db.bookingSlot.findFirst.mock.calls[0][0].where).toMatchObject({
      courtId: BigInt(2),
      bookingId: { not: BigInt(10) },
    });
    db.bookingSlot.findFirst.mockResolvedValue({ id: BigInt(1) });
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).rejects.toMatchObject({
      status: 409, message: "That slot was just taken — pick another.",
    });
  });

  it("creditCovers false when balance < due", async () => {
    db.customer.findUniqueOrThrow.mockResolvedValue({ creditBalance: 5 });
    const q = await quoteBookingModification(BigInt(10), BigInt(7), INPUT);
    expect(q.due).toBe(15);
    expect(q.creditCovers).toBe(false);
  });

  it("404 when not the customer's or not the active version", async () => {
    db.booking.findFirst.mockResolvedValue(null);
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).rejects.toMatchObject({ status: 404 });
    mockBooking({ status: "cancelled", modifications: [{ status: "paid" }] });
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).rejects.toMatchObject({ status: 404 });
  });

  it("409 with the brief's messages for blocks", async () => {
    mockBooking({ modifiedCount: 2 });
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).rejects.toMatchObject({
      status: 409, message: "This booking was already changed 2 times.",
    });
    mockBooking();
    db.booking.count.mockResolvedValue(1);
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).rejects.toMatchObject({
      status: 409, message: "A change is already being paid.",
    });
    db.booking.count.mockResolvedValue(0);
    mockBooking({ bookingSlots: [{ slotDate: new Date("2026-11-10T00:00:00Z"), hour: hhmmToDate("08:00") }] });
    await expect(quoteBookingModification(BigInt(10), BigInt(7), INPUT)).rejects.toMatchObject({
      status: 409, message: "Changes close 2 hours before the session. Call the front desk.",
    });
  });
});

describe("modifyCustomerBooking (apply now)", () => {
  const INPUT = {
    courtId: "2",
    date: "2026-11-15",
    hours: ["18:00", "18:30"], // one hour
    pricingMode: "full_court" as const,
    peopleCount: 1,
  };
  const OLD_ID = BigInt(10);
  const NEW_ID = BigInt(11);
  const CUSTOMER = BigInt(7);
  const CREDITS_METHOD = BigInt(4);
  const KHQR_METHOD = BigInt(3);

  function mockOld(over: Record<string, unknown> = {}) {
    db.booking.findFirst.mockResolvedValue({
      id: OLD_ID,
      no: "GSC-0042",
      customerId: CUSTOMER,
      branchId: BigInt(1),
      courtId: BigInt(5),
      trainerId: null,
      couponId: null,
      coupon: null,
      court: { courtTypeId: BigInt(1) },
      paymentMethodId: CREDITS_METHOD,
      status: "paid",
      source: "mini_app",
      referenceBookingId: null,
      modifiedCount: 0,
      modifications: [],
      total: 30,
      bookingSlots: [{ slotDate: new Date("2026-11-20T00:00:00Z"), hour: hhmmToDate("17:00") }],
      ...over,
    });
  }
  function mockRate(rate: number) {
    db.courtSlot.findFirst.mockResolvedValue({
      id: BigInt(50),
      weekdayFullCourtRate: rate,
      weekdayPerPersonRate: rate,
      weekendFullCourtRate: rate,
      weekendPerPersonRate: rate,
      holidayFullCourtRate: rate,
      holidayPerPersonRate: rate,
    });
  }
  const p2002 = (target: unknown) =>
    Object.assign(new Error("Unique constraint failed"), { code: "P2002", meta: { target } });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
    mockOld();
    mockRate(30); // one hour at $30 -> subtotal 30
    db.booking.count.mockResolvedValue(0);
    db.court.findUnique.mockResolvedValue({
      id: BigInt(2), courtTypeId: BigInt(1), branchId: BigInt(1), status: "active", isActive: true, deletedAt: null,
    });
    db.courtSlotBlock.findFirst.mockResolvedValue(null);
    db.bookingSlot.findFirst.mockResolvedValue(null);
    db.customer.findUniqueOrThrow.mockResolvedValue({ creditBalance: 100 });
    tx.booking.create.mockResolvedValue({ id: NEW_ID });
    tx.booking.updateMany.mockResolvedValue({ count: 1 });
    tx.booking.findUniqueOrThrow.mockResolvedValue({ couponId: null, customerId: CUSTOMER });
    // The old row's slots as finalize reads them before freeing them.
    tx.bookingSlot.findMany.mockResolvedValue([
      { courtId: BigInt(5), slotDate: new Date("2026-11-20T00:00:00Z"), hour: hhmmToDate("17:00"), court: { code: "C5" } },
    ]);
    tx.bookingSlot.deleteMany.mockResolvedValue({ count: 2 });
    tx.bookingSlot.createMany.mockResolvedValue({ count: 2 });
    tx.couponRedemption.updateMany.mockResolvedValue({ count: 0 });
    tx.couponRedemption.create.mockResolvedValue({});
    debitMock.mockResolvedValue({});
    refundMock.mockResolvedValue({});
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    ["left out: keeps the booking's", {}, "Bring shuttles"],
    ["sent: replaces it", { customerNote: "Two rackets" }, "Two rackets"],
    ["sent empty: clears it", { customerNote: "" }, null],
  ])("customer note %s", async (_name, over, expected) => {
    mockOld({ customerNote: "Bring shuttles" });
    await modifyCustomerBooking(OLD_ID, CUSTOMER, { ...INPUT, ...over });
    expect(tx.booking.create.mock.calls[0][0].data.customerNote).toBe(expected);
  });

  it("same price: one transaction, old -> modified, new paid version, slots moved, no ledger", async () => {
    const r = await modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT);

    expect(r).toEqual({ status: "applied", bookingId: NEW_ID, due: 0, refunded: 0, debited: 0 });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.$transaction.mock.calls[0][1]).toEqual(BOOKING_TRANSACTION_OPTIONS);

    expect(tx.booking.create).toHaveBeenCalledWith({
      data: {
        no: "GSC-0042",
        customerId: CUSTOMER,
        branchId: BigInt(1),
        courtId: BigInt(2),
        trainerId: null,
        couponId: null,
        paymentMethodId: CREDITS_METHOD,
        pricingMode: "full_court",
        rateTier: "weekend", // 2026-11-15 is a Sunday
        peopleCount: 1,
        billedPeople: 1,
        subTotal: 30,
        discountTotal: 0,
        total: 30,
        bookingAmount: 30,
        addOnsAmount: 0,
        bookingDiscount: 0,
        addOnsDiscount: 0,
        bookingTotal: 30,
        addOnsTotal: 0,
        status: "paid",
        source: "mini_app",
        createdBy: null,
        internalNote: null,
        cancelReason: null,
        cancelNote: null,
        referenceBookingId: OLD_ID,
        modifiedCount: 1,
        bookingAddOns: { create: [] },
      },
      select: { id: true },
    });
    // No nested slots on the create: they go in after the old ones are deleted.
    expect(tx.booking.create.mock.calls[0][0].data.bookingSlots).toBeUndefined();

    // The claim also keeps the session the old row held (its slots go next).
    expect(tx.booking.updateMany).toHaveBeenCalledWith({
      where: { id: OLD_ID, status: "paid", modifiedCount: 0 },
      data: {
        status: "cancelled",
        previousSession: { courtId: "5", courtCode: "C5", date: "2026-11-20", hours: ["17:00"] },
      },
    });
    expect(tx.bookingSlot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { bookingId: OLD_ID } }),
    );
    expect(tx.bookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: OLD_ID } });
    expect(tx.bookingSlot.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          bookingId: NEW_ID, courtId: BigInt(2), courtSlotId: BigInt(50), trainerId: null,
          slotDate: new Date("2026-11-15T00:00:00.000Z"), hour: hhmmToDate("18:00"), amount: 15,
        }),
        expect.objectContaining({
          bookingId: NEW_ID, courtId: BigInt(2), courtSlotId: BigInt(50), trainerId: null,
          slotDate: new Date("2026-11-15T00:00:00.000Z"), hour: hhmmToDate("18:30"), amount: 15,
        }),
      ],
    });
    expect(Number(tx.bookingSlot.createMany.mock.calls[0][0].data[0].rate)).toBe(30);

    // create -> claim old -> delete old slots -> insert new slots
    const order = [
      tx.booking.create.mock.invocationCallOrder[0],
      tx.booking.updateMany.mock.invocationCallOrder[0],
      tx.bookingSlot.deleteMany.mock.invocationCallOrder[0],
      tx.bookingSlot.createMany.mock.invocationCallOrder[0],
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    expect(debitMock).not.toHaveBeenCalled();
    expect(refundMock).not.toHaveBeenCalled();
    expect(tx.couponRedemption.create).not.toHaveBeenCalled();
    // Writes only ever go through the transaction client.
    expect(db.booking.updateMany).not.toHaveBeenCalled();
    expect(db.booking.create).not.toHaveBeenCalled();
  });

  it("cheaper (due -8): refunds the difference to credit on the new booking", async () => {
    mockRate(14);
    mockOld({ total: 22 });
    const r = await modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT);
    expect(refundMock).toHaveBeenCalledWith(tx, CUSTOMER, 8, {
      action: "Booking modified — difference refunded",
      bookingId: NEW_ID,
    });
    expect(debitMock).not.toHaveBeenCalled();
    expect(r).toEqual({ status: "applied", bookingId: NEW_ID, due: -8, refunded: 8, debited: 0 });
    // Ledger after the slots are in.
    expect(refundMock.mock.invocationCallOrder[0]).toBeGreaterThan(
      tx.bookingSlot.createMany.mock.invocationCallOrder[0],
    );
  });

  it("more by credits (due 10): debits the difference", async () => {
    mockOld({ total: 20 });
    const r = await modifyCustomerBooking(OLD_ID, CUSTOMER, { ...INPUT, payWith: "credits" });
    expect(debitMock).toHaveBeenCalledWith(tx, CUSTOMER, 10, {
      action: "Booking modified — paid difference",
      bookingId: NEW_ID,
    });
    expect(refundMock).not.toHaveBeenCalled();
    expect(r).toEqual({ status: "applied", bookingId: NEW_ID, due: 10, refunded: 0, debited: 10 });
  });

  it("more by credits, short balance: 422 and the whole transaction rolls back", async () => {
    mockOld({ total: 20 });
    debitMock.mockRejectedValue(new InsufficientCreditError());
    await expect(
      modifyCustomerBooking(OLD_ID, CUSTOMER, { ...INPUT, payWith: "credits" }),
    ).rejects.toMatchObject({ status: 422, message: "Not enough credits balance" });
    // The claim ran inside the transaction callback — the throw rolls it back;
    // nothing touched the old row outside it.
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.booking.updateMany).not.toHaveBeenCalled();
  });

  it("due > 0 without payWith: 422 before any write", async () => {
    mockOld({ total: 20 });
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toMatchObject({
      status: 422, message: "Choose how to pay.",
    });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(tx.booking.create).not.toHaveBeenCalled();
  });

  it("second concurrent apply: claim matches 0 rows -> 409, no slots or ledger", async () => {
    tx.booking.updateMany.mockResolvedValue({ count: 0 });
    mockRate(14);
    mockOld({ total: 22 });
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toMatchObject({
      status: 409, message: "This booking was changed in the meantime.",
    });
    expect(tx.bookingSlot.deleteMany).not.toHaveBeenCalled();
    expect(tx.bookingSlot.createMany).not.toHaveBeenCalled();
    expect(refundMock).not.toHaveBeenCalled();
  });

  it("concurrent apply losing on (no, modified_count): 409 changed", async () => {
    tx.booking.create.mockRejectedValue(p2002("bookings_no_version_key"));
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toMatchObject({
      status: 409, message: "This booking was changed in the meantime.",
    });
    expect(tx.booking.updateMany).not.toHaveBeenCalled();
  });

  it("slot taken at insert: 409 slot taken", async () => {
    tx.bookingSlot.createMany.mockRejectedValue(p2002(["booking_slots_slot"]));
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toMatchObject({
      status: 409, message: "That slot was just taken — pick another.",
    });
  });

  it("any other error rethrows as is", async () => {
    const boom = new Error("connection lost");
    tx.bookingSlot.createMany.mockRejectedValue(boom);
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toBe(boom);
  });

  it("coupon: the active redemption MOVES to the new row with the new discount (no new use)", async () => {
    mockOld({
      total: 25,
      discountTotal: 5,
      couponId: BigInt(3),
      coupon: { discountType: "fixed", discountValue: 5, redeemCode: "FIVE" },
    });
    tx.couponRedemption.updateMany.mockResolvedValue({ count: 1 });
    await modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT);

    expect(tx.booking.create.mock.calls[0][0].data).toMatchObject({
      couponId: BigInt(3), discountTotal: 5, total: 25, subTotal: 30,
    });
    expect(tx.couponRedemption.updateMany).toHaveBeenCalledTimes(1);
    // Same 5 discount before and after: the row moves by 0 (it holds 5).
    expect(tx.couponRedemption.updateMany).toHaveBeenCalledWith({
      where: { bookingId: OLD_ID, isActive: true },
      data: { bookingId: NEW_ID, discountAmount: { increment: 0 } },
    });
    // The coupon usage report counts every redemption row: none is added.
    expect(tx.couponRedemption.create).not.toHaveBeenCalled();
  });

  it("price breakdown: the new row gets the split recalculated, not copied (2026-11-26)", async () => {
    // New session: court $30. Kept add-ons: Coach $10 (coupon applicable),
    // Water $2 (not). 10% of the coupon base $40 = $4, shared 3 / 1.
    mockOld({
      total: 38,
      discountTotal: 4,
      couponId: BigInt(3),
      coupon: { discountType: "percent", discountValue: 10, redeemCode: "TEN" },
      bookingAddOns: [
        { addOnId: BigInt(5), name: "Coach", price: 10, quantity: 1, amount: 10, couponApplicable: true, priceUnit: "booking", hours: null },
        { addOnId: BigInt(6), name: "Water", price: 1, quantity: 2, amount: 2, couponApplicable: false, priceUnit: "booking", hours: null },
      ],
    });
    tx.couponRedemption.updateMany.mockResolvedValue({ count: 1 });

    await modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT);

    expect(tx.booking.create.mock.calls[0][0].data).toMatchObject({
      subTotal: 42,
      discountTotal: 4,
      total: 38,
      bookingAmount: 30,
      addOnsAmount: 12,
      bookingDiscount: 3,
      addOnsDiscount: 1,
      bookingTotal: 27,
      addOnsTotal: 11,
    });
  });

  it("paymentMethodId: old credits + more by credits -> credits", async () => {
    mockOld({ total: 20, paymentMethodId: CREDITS_METHOD });
    await modifyCustomerBooking(OLD_ID, CUSTOMER, { ...INPUT, payWith: "credits" });
    expect(tx.booking.create.mock.calls[0][0].data.paymentMethodId).toBe(CREDITS_METHOD);
  });

  it("paymentMethodId: old khqr stays khqr (credit shows from the ledger)", async () => {
    mockOld({ total: 20, paymentMethodId: KHQR_METHOD });
    await modifyCustomerBooking(OLD_ID, CUSTOMER, { ...INPUT, payWith: "credits" });
    expect(tx.booking.create.mock.calls[0][0].data.paymentMethodId).toBe(KHQR_METHOD);
    vi.clearAllMocks();
    tx.booking.create.mockResolvedValue({ id: NEW_ID });
    tx.booking.updateMany.mockResolvedValue({ count: 1 });
    mockRate(14);
    mockOld({ total: 22, paymentMethodId: KHQR_METHOD });
    await modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT);
    expect(tx.booking.create.mock.calls[0][0].data.paymentMethodId).toBe(KHQR_METHOD);
  });

  it("errors from the quote (eligibility) surface before the transaction", async () => {
    mockOld({ modifiedCount: 2 });
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toMatchObject({ status: 409 });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("finalizeModificationTx", () => {
  const DAY = new Date("2026-11-15T00:00:00.000Z");
  beforeEach(() => {
    vi.clearAllMocks();
    tx.booking.updateMany.mockResolvedValue({ count: 1 });
    tx.bookingSlot.findMany.mockResolvedValue([
      { courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("17:00"), court: { code: "A2" } },
      { courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("17:30"), court: { code: "A2" } },
    ]);
    tx.bookingSlot.deleteMany.mockResolvedValue({ count: 1 });
    tx.couponRedemption.updateMany.mockResolvedValue({ count: 1 });
  });

  it("claims on status paid + modifiedCount, keeping the old session, then deletes slots and moves the voucher", async () => {
    await finalizeModificationTx(
      tx as never,
      { id: BigInt(10), modifiedCount: 1, discountTotal: 5 },
      BigInt(12),
      4.5,
    );
    expect(tx.bookingSlot.findMany).toHaveBeenCalledWith({
      where: { bookingId: BigInt(10) },
      orderBy: [{ slotDate: "asc" }, { hour: "asc" }],
      select: { courtId: true, slotDate: true, hour: true, court: { select: { code: true } } },
    });
    expect(tx.booking.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(10), status: "paid", modifiedCount: 1 },
      data: {
        status: "cancelled",
        previousSession: { courtId: "2", courtCode: "A2", date: "2026-11-15", hours: ["17:00", "17:30"] },
      },
    });
    // Read before the claim, the claim before the slots go.
    expect(tx.bookingSlot.findMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.booking.updateMany.mock.invocationCallOrder[0],
    );
    expect(tx.booking.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      tx.bookingSlot.deleteMany.mock.invocationCallOrder[0],
    );
    // One court: the row held the old 5, so 5 − 0.5 = the new 4.5, as before.
    expect(tx.couponRedemption.updateMany).toHaveBeenCalledWith({
      where: { bookingId: BigInt(10), isActive: true },
      data: { bookingId: BigInt(12), discountAmount: { increment: -0.5 } },
    });
    expect(tx.couponRedemption.create).not.toHaveBeenCalled();
  });

  // The group's first booking holds the whole checkout's redemption (6.80);
  // its own share is 3.40. The row moves by this booking's change only.
  it("a group's first booking: the redemption moves by this booking's change, not to its share", async () => {
    let amount = 6.8;
    tx.couponRedemption.updateMany.mockImplementation(
      async ({ data }: { data: { discountAmount: number | { increment: number } } }) => {
        const d = data.discountAmount;
        amount = typeof d === "number" ? d : Math.round((amount + d.increment) * 100) / 100;
        return { count: 1 };
      },
    );
    await finalizeModificationTx(
      tx as never,
      { id: BigInt(10), modifiedCount: 0, discountTotal: 3.4 },
      BigInt(12),
      4,
    );
    expect(amount).toBe(7.4);
  });

  it("an old row with no slots left is claimed without a previous session", async () => {
    tx.bookingSlot.findMany.mockResolvedValue([]);
    await finalizeModificationTx(tx as never, { id: BigInt(10), modifiedCount: 0, discountTotal: 0 }, BigInt(12), 0);
    expect(tx.booking.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(10), status: "paid", modifiedCount: 0 },
      data: { status: "cancelled" },
    });
  });

  it("0 rows claimed -> 409 and nothing else written", async () => {
    tx.booking.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      finalizeModificationTx(tx as never, { id: BigInt(10), modifiedCount: 1, discountTotal: 0 }, BigInt(12), 0),
    ).rejects.toMatchObject({ status: 409, message: "This booking was changed in the meantime." });
    expect(tx.bookingSlot.deleteMany).not.toHaveBeenCalled();
    expect(tx.couponRedemption.updateMany).not.toHaveBeenCalled();
  });
});

describe("modifyCustomerBooking (more by KHQR: hold + checkout)", () => {
  const OLD_ID = BigInt(10);
  const NEW_ID = BigInt(11);
  const CUSTOMER = BigInt(7);
  const KHQR_METHOD = BigInt(3);
  const DAY = new Date("2026-11-15T00:00:00.000Z");
  // Old: court 2, 17:00–18:00. New: court 2, 17:00–19:00.
  const INPUT = {
    courtId: "2",
    date: "2026-11-15",
    hours: ["17:00", "17:30", "18:00", "18:30"],
    pricingMode: "full_court" as const,
    peopleCount: 1,
    payWith: "khqr" as const,
  };
  const EXPIRES = new Date("2026-11-10T00:03:00Z");

  function mockOld(over: Record<string, unknown> = {}) {
    db.booking.findFirst.mockResolvedValue({
      id: OLD_ID,
      no: "GSC-0042",
      customerId: CUSTOMER,
      branchId: BigInt(1),
      courtId: BigInt(2),
      trainerId: null,
      couponId: null,
      coupon: null,
      court: { courtTypeId: BigInt(1) },
      paymentMethodId: KHQR_METHOD,
      status: "paid",
      source: "mini_app",
      referenceBookingId: null,
      modifiedCount: 0,
      modifications: [],
      total: 30,
      bookingSlots: [
        { courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("17:00") },
        { courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("17:30") },
      ],
      ...over,
    });
  }
  function mockRate(rate: number) {
    db.courtSlot.findFirst.mockResolvedValue({
      id: BigInt(50),
      weekdayFullCourtRate: rate,
      weekdayPerPersonRate: rate,
      weekendFullCourtRate: rate,
      weekendPerPersonRate: rate,
      holidayFullCourtRate: rate,
      holidayPerPersonRate: rate,
    });
  }
  const p2002 = (target: unknown) =>
    Object.assign(new Error("Unique constraint failed"), { code: "P2002", meta: { target } });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
    mockOld();
    // $40 an hour now (the old hour was $30): 2h -> subtotal 80, due 50.
    mockRate(40);
    db.booking.count.mockResolvedValue(0);
    db.court.findUnique.mockResolvedValue({
      id: BigInt(2), courtTypeId: BigInt(1), branchId: BigInt(1), status: "active", isActive: true, deletedAt: null,
    });
    db.courtSlotBlock.findFirst.mockResolvedValue(null);
    db.bookingSlot.findFirst.mockResolvedValue(null);
    db.customer.findUniqueOrThrow.mockResolvedValue({ creditBalance: 0 });
    tx.booking.count.mockResolvedValue(1); // the old row is still paid at the priced version
    tx.booking.create.mockResolvedValue({ id: NEW_ID });
    tx.bookingSlot.createMany.mockResolvedValue({ count: 2 });
    paymentsMock.createBookingPayment.mockResolvedValue({
      tranId: "GSC-MOD-1",
      amount: 50,
      expiresAt: EXPIRES,
      qrString: "qr",
      checkoutQrUrl: null,
      abapayDeeplink: null,
    });
    paymentsMock.releaseBookingHold.mockResolvedValue(true);
  });
  afterEach(() => vi.useRealTimers());

  it("keeps shared hours on the old booking until paid", async () => {
    const r = await modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT);

    expect(r).toEqual({
      status: "pending",
      bookingId: NEW_ID,
      due: 50,
      payment: { tranId: "GSC-MOD-1", expiresAt: EXPIRES, deeplink: null },
    });

    // One transaction: the new version, pending, with Task 4's columns.
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.$transaction.mock.calls[0][1]).toEqual(BOOKING_TRANSACTION_OPTIONS);
    expect(tx.booking.create).toHaveBeenCalledWith({
      data: {
        no: "GSC-0042",
        customerId: CUSTOMER,
        branchId: BigInt(1),
        courtId: BigInt(2),
        trainerId: null,
        couponId: null,
        paymentMethodId: KHQR_METHOD,
        pricingMode: "full_court",
        rateTier: "weekend",
        peopleCount: 1,
        billedPeople: 1,
        subTotal: 80,
        discountTotal: 0,
        total: 80,
        bookingAmount: 80,
        addOnsAmount: 0,
        bookingDiscount: 0,
        addOnsDiscount: 0,
        bookingTotal: 80,
        addOnsTotal: 0,
        status: "pending",
        source: "mini_app",
        createdBy: null,
        internalNote: null,
        cancelReason: null,
        cancelNote: null,
        referenceBookingId: OLD_ID,
        modifiedCount: 1,
        bookingAddOns: { create: [] },
      },
      select: { id: true },
    });

    // Only the extra hours are held by the new row.
    expect(tx.bookingSlot.createMany).toHaveBeenCalledTimes(1);
    const held = tx.bookingSlot.createMany.mock.calls[0][0].data;
    expect(held).toHaveLength(2);
    expect(held).toEqual([
      expect.objectContaining({ bookingId: NEW_ID, courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("18:00"), amount: 20, trainerId: null }),
      expect.objectContaining({ bookingId: NEW_ID, courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("18:30"), amount: 20, trainerId: null }),
    ]);

    // The shared hours ride on the payment, at the NEW rate and amount.
    expect(paymentsMock.createBookingPayment).toHaveBeenCalledTimes(1);
    const [[forPayment], paymentInput, customerId] = paymentsMock.createBookingPayment.mock.calls[0];
    expect(customerId).toBe(CUSTOMER);
    expect(forPayment.id).toBe(NEW_ID);
    expect(paymentInput).toEqual({
      paymentOption: "abapay_khqr",
      amount: 50,
      attributes: {
        modify: {
          sharedSlots: [
            { courtSlotId: "50", courtId: "2", slotDate: "2026-11-15", hour: "17:00", rate: 40, amount: 20, trainerId: null },
            { courtSlotId: "50", courtId: "2", slotDate: "2026-11-15", hour: "17:30", rate: 40, amount: 20, trainerId: null },
          ],
        },
      },
    });
    // The payment's own snapshot promises no credit on top of the bank
    // amount (promisedCredit = courtTotal - discount - amount = 0), so the
    // split-booking debit can never fire for a change.
    expect(Number(forPayment.subTotal) - Number(forPayment.discountTotal) - 50).toBe(0);
    // Checkout opened after the hold committed.
    expect(paymentsMock.createBookingPayment.mock.invocationCallOrder[0]).toBeGreaterThan(
      tx.bookingSlot.createMany.mock.invocationCallOrder[0],
    );

    // Old row: no writes at all.
    expect(tx.booking.updateMany).not.toHaveBeenCalled();
    expect(tx.bookingSlot.deleteMany).not.toHaveBeenCalled();
    expect(tx.couponRedemption.updateMany).not.toHaveBeenCalled();
    expect(tx.couponRedemption.create).not.toHaveBeenCalled();
    expect(db.booking.updateMany).not.toHaveBeenCalled();
    expect(debitMock).not.toHaveBeenCalled();
    expect(refundMock).not.toHaveBeenCalled();
    expect(paymentsMock.releaseBookingHold).not.toHaveBeenCalled();
  });

  it("different court -> no shared slots", async () => {
    mockOld({
      courtId: BigInt(5),
      bookingSlots: [
        { courtId: BigInt(5), slotDate: DAY, hour: hhmmToDate("17:00") },
        { courtId: BigInt(5), slotDate: DAY, hour: hhmmToDate("17:30") },
      ],
    });
    await modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT);

    const held = tx.bookingSlot.createMany.mock.calls[0][0].data;
    expect(held.map((s: { hour: Date }) => s.hour)).toEqual(
      ["17:00", "17:30", "18:00", "18:30"].map(hhmmToDate),
    );
    expect(paymentsMock.createBookingPayment.mock.calls[0][1].attributes).toEqual({
      modify: { sharedSlots: [] },
    });
  });

  it("different date, same court and hours -> not shared", async () => {
    mockOld({
      bookingSlots: [
        { courtId: BigInt(2), slotDate: new Date("2026-11-16T00:00:00Z"), hour: hhmmToDate("17:00") },
      ],
    });
    await modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT);
    expect(tx.bookingSlot.createMany.mock.calls[0][0].data).toHaveLength(4);
    expect(paymentsMock.createBookingPayment.mock.calls[0][1].attributes.modify.sharedSlots).toEqual([]);
  });

  it("every new hour already held (per-person, more people): no slot insert, all shared", async () => {
    mockOld({
      trainerId: BigInt(8),
      bookingSlots: [
        { courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("17:00") },
        { courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("17:30") },
      ],
    });
    mockRate(10);
    await modifyCustomerBooking(OLD_ID, CUSTOMER, {
      ...INPUT,
      hours: ["17:00", "17:30"],
      pricingMode: "per_person",
      peopleCount: 4, // 2 halves x 10 x 4 / 2 = 40, due 10
    });
    expect(tx.bookingSlot.createMany).not.toHaveBeenCalled();
    const [, paymentInput] = paymentsMock.createBookingPayment.mock.calls[0];
    expect(paymentInput.amount).toBe(10);
    expect(paymentInput.attributes.modify.sharedSlots).toEqual([
      { courtSlotId: "50", courtId: "2", slotDate: "2026-11-15", hour: "17:00", rate: 10, amount: 20, trainerId: "8" },
      { courtSlotId: "50", courtId: "2", slotDate: "2026-11-15", hour: "17:30", rate: 10, amount: 20, trainerId: "8" },
    ]);
  });

  it("passes the phone's deeplink option through", async () => {
    await modifyCustomerBooking(OLD_ID, CUSTOMER, { ...INPUT, paymentOption: "abapay_khqr_deeplink" });
    expect(paymentsMock.createBookingPayment.mock.calls[0][1].paymentOption).toBe("abapay_khqr_deeplink");
  });

  it("couponed booking: the new row carries the coupon, no redemption is written at hold time", async () => {
    mockOld({
      total: 25,
      discountTotal: 5,
      couponId: BigInt(3),
      coupon: { discountType: "fixed", discountValue: 5, redeemCode: "FIVE" },
    });
    const r = await modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT);
    expect(r.due).toBe(50); // 80 - 5 - 25
    expect(tx.booking.create.mock.calls[0][0].data).toMatchObject({
      couponId: BigInt(3), subTotal: 80, discountTotal: 5, total: 75, status: "pending",
    });
    expect(tx.couponRedemption.create).not.toHaveBeenCalled();
    expect(tx.couponRedemption.updateMany).not.toHaveBeenCalled();
    expect(paymentsMock.createBookingPayment.mock.calls[0][1].amount).toBe(50);
  });

  it("re-checks in the hold transaction that the old row is still paid at the priced version", async () => {
    await modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT);
    expect(tx.booking.count).toHaveBeenCalledWith({
      where: { id: OLD_ID, status: "paid", modifiedCount: 0 },
    });
    expect(tx.booking.count.mock.invocationCallOrder[0]).toBeLessThan(
      tx.booking.create.mock.invocationCallOrder[0],
    );
  });

  it("old row changed or cancelled since the quote: 409 changed, nothing created, no checkout", async () => {
    tx.booking.count.mockResolvedValue(0);
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toMatchObject({
      status: 409, message: "This booking was changed in the meantime.",
    });
    expect(tx.booking.create).not.toHaveBeenCalled();
    expect(tx.bookingSlot.createMany).not.toHaveBeenCalled();
    expect(paymentsMock.createBookingPayment).not.toHaveBeenCalled();
    expect(paymentsMock.releaseBookingHold).not.toHaveBeenCalled();
  });

  it("losing on (no, modified_count): 409 changed, no checkout", async () => {
    tx.booking.create.mockRejectedValue(p2002("bookings_no_version_key"));
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toMatchObject({
      status: 409, message: "This booking was changed in the meantime.",
    });
    expect(tx.bookingSlot.createMany).not.toHaveBeenCalled();
    expect(paymentsMock.createBookingPayment).not.toHaveBeenCalled();
  });

  it("extra hour taken at insert: 409 slot taken, no checkout", async () => {
    tx.bookingSlot.createMany.mockRejectedValue(p2002(["booking_slots_slot"]));
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toMatchObject({
      status: 409, message: "That slot was just taken — pick another.",
    });
    expect(paymentsMock.createBookingPayment).not.toHaveBeenCalled();
  });

  it("checkout can't be opened: the hold is released, then the error rethrown", async () => {
    const gateway = Object.assign(new Error("Could not reach the payment gateway. Please try again."), { status: 502 });
    paymentsMock.createBookingPayment.mockRejectedValue(gateway);
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toBe(gateway);
    expect(paymentsMock.releaseBookingHold).toHaveBeenCalledWith(NEW_ID);
    // Old row still untouched.
    expect(tx.booking.updateMany).not.toHaveBeenCalled();
    expect(db.booking.updateMany).not.toHaveBeenCalled();
  });

  it("a failing release doesn't hide the checkout error", async () => {
    const gateway = new Error("gateway");
    paymentsMock.createBookingPayment.mockRejectedValue(gateway);
    paymentsMock.releaseBookingHold.mockRejectedValue(new Error("db down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toBe(gateway);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("retry after a failed attempt: a new (no, 1) pending row is created", async () => {
    // A failed attempt (ref A, count 1) is not an open attempt; the partial
    // unique index skips `failed`, so the mocked create is not refused.
    // (Real-DB check: Task 9.)
    const r = await modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT);
    expect(db.booking.count).toHaveBeenCalledWith({
      where: { referenceBookingId: OLD_ID, status: "pending" },
    });
    expect(r.status).toBe("pending");
    expect(tx.booking.create.mock.calls[0][0].data).toMatchObject({
      referenceBookingId: OLD_ID, modifiedCount: 1, status: "pending",
    });
  });

  it("an open attempt blocks another change (409 change in progress)", async () => {
    db.booking.count.mockResolvedValue(1);
    await expect(modifyCustomerBooking(OLD_ID, CUSTOMER, INPUT)).rejects.toMatchObject({
      status: 409, message: "A change is already being paid.",
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("settleModificationTx", () => {
  const OLD_ID = BigInt(10);
  const NEW_ID = BigInt(11);
  const DAY = new Date("2026-11-15T00:00:00.000Z");
  const shared = [
    { courtSlotId: "50", courtId: "2", slotDate: "2026-11-15", hour: "17:00", rate: 40, amount: 20, trainerId: null },
    { courtSlotId: "50", courtId: "2", slotDate: "2026-11-15", hour: "17:30", rate: 40, amount: 20, trainerId: "8" },
  ];
  const payment = (attributes: unknown = { modify: { sharedSlots: shared } }) => ({
    id: BigInt(99),
    bookingId: NEW_ID,
    attributes,
    customerId: BigInt(7),
    amount: 50,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    // The new version, as settle reads it.
    tx.booking.findUniqueOrThrow.mockResolvedValue({
      referenceBookingId: OLD_ID,
      modifiedCount: 1,
      discountTotal: 5,
      couponId: BigInt(3),
      customerId: BigInt(7),
    });
    tx.bookingSlot.findMany.mockResolvedValue([
      { courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("17:00"), court: { code: "A2" } },
      { courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("17:30"), court: { code: "A2" } },
    ]);
    tx.booking.updateMany.mockResolvedValue({ count: 1 });
    tx.bookingSlot.deleteMany.mockResolvedValue({ count: 2 });
    tx.bookingSlot.createMany.mockResolvedValue({ count: 2 });
    tx.couponRedemption.updateMany.mockResolvedValue({ count: 1 });
    tx.couponRedemption.create.mockResolvedValue({});
  });

  it("applies: old -> modified (on the version priced), old slots freed, coupon moved, shared slots on the new row", async () => {
    const out = await settleModificationTx(tx as never, payment());
    expect(out).toBe("applied");

    expect(tx.booking.updateMany).toHaveBeenCalledWith({
      where: { id: OLD_ID, status: "paid", modifiedCount: 0 },
      data: {
        status: "cancelled",
        previousSession: { courtId: "2", courtCode: "A2", date: "2026-11-15", hours: ["17:00", "17:30"] },
      },
    });
    expect(tx.bookingSlot.deleteMany).toHaveBeenCalledWith({ where: { bookingId: OLD_ID } });
    // The old version's discount is read to move the redemption by the change.
    expect(tx.booking.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: OLD_ID },
      select: { discountTotal: true },
    });
    expect(tx.couponRedemption.updateMany).toHaveBeenCalledWith({
      where: { bookingId: OLD_ID, isActive: true },
      data: { bookingId: NEW_ID, discountAmount: { increment: 0 } },
    });
    expect(tx.couponRedemption.create).not.toHaveBeenCalled();
    expect(tx.bookingSlot.createMany).toHaveBeenCalledWith({
      data: [
        { bookingId: NEW_ID, courtSlotId: BigInt(50), courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("17:00"), rate: 40, amount: 20, trainerId: null },
        { bookingId: NEW_ID, courtSlotId: BigInt(50), courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("17:30"), rate: 40, amount: 20, trainerId: BigInt(8) },
      ],
    });
    // Shared hours go in only after the old ones are deleted.
    expect(tx.bookingSlot.createMany.mock.invocationCallOrder[0]).toBeGreaterThan(
      tx.bookingSlot.deleteMany.mock.invocationCallOrder[0],
    );
  });

  it("no shared slots: nothing to insert, still applied", async () => {
    expect(await settleModificationTx(tx as never, payment({ modify: { sharedSlots: [] } }))).toBe("applied");
    expect(tx.bookingSlot.createMany).not.toHaveBeenCalled();
    expect(tx.booking.updateMany).toHaveBeenCalledTimes(1);
  });

  it("old no longer paid (claim 0 rows) -> conflict, nothing written", async () => {
    tx.booking.updateMany.mockResolvedValue({ count: 0 });
    expect(await settleModificationTx(tx as never, payment())).toBe("conflict");
    expect(tx.bookingSlot.deleteMany).not.toHaveBeenCalled();
    expect(tx.bookingSlot.createMany).not.toHaveBeenCalled();
    expect(tx.couponRedemption.create).not.toHaveBeenCalled();
  });

  it("a shared hour the old booking no longer holds -> conflict before any write", async () => {
    tx.bookingSlot.findMany.mockResolvedValue([
      { courtId: BigInt(2), slotDate: DAY, hour: hhmmToDate("17:00") },
    ]);
    expect(await settleModificationTx(tx as never, payment())).toBe("conflict");
    expect(tx.booking.updateMany).not.toHaveBeenCalled();
    expect(tx.bookingSlot.createMany).not.toHaveBeenCalled();
  });

  it("malformed attributes throw (the transaction rolls back, payment stays claimable)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const bad of [null, {}, { modify: {} }, { modify: { sharedSlots: [{ hour: "17:00" }] } }]) {
      await expect(settleModificationTx(tx as never, payment(bad))).rejects.toThrow();
    }
    expect(tx.booking.updateMany).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("any other error from finalize propagates", async () => {
    const boom = new Error("connection lost");
    tx.bookingSlot.deleteMany.mockRejectedValue(boom);
    await expect(settleModificationTx(tx as never, payment())).rejects.toBe(boom);
  });
});
