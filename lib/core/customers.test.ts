import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { debitCustomerCreditTx, InsufficientCreditError, topUpCustomerCreditTx } from "./customers";

/** Minimal stand-in for Prisma's transaction client — enough surface for the
 *  two calls topUpCustomerCreditTx makes, so the ledger write can be asserted
 *  without a database. */
function fakeTx(balanceAfter: number) {
  const created: unknown[] = [];
  const tx = {
    customer: {
      update: vi.fn().mockResolvedValue({}),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ creditBalance: balanceAfter }),
    },
    creditHistoryLog: {
      create: vi.fn().mockImplementation(({ data }) => {
        created.push(data);
        return Promise.resolve(data);
      }),
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, raw: tx, created };
}

/** Minimal stand-in for the debit's surface — adds the balance-guard
 *  `updateMany` the debit uses (the top-up/refund helpers above never call
 *  it, hence the separate fake). */
function fakeDebitTx(balanceAfter: number, updateManyCount = 1) {
  const created: unknown[] = [];
  const tx = {
    customer: {
      updateMany: vi.fn().mockResolvedValue({ count: updateManyCount }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ creditBalance: balanceAfter }),
    },
    creditHistoryLog: {
      create: vi.fn().mockImplementation(({ data }) => {
        created.push(data);
        return Promise.resolve(data);
      }),
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, raw: tx, created };
}

describe("topUpCustomerCreditTx", () => {
  it("increments the balance by the purchased amount", async () => {
    const { tx, raw } = fakeTx(50);
    await topUpCustomerCreditTx(tx, BigInt(7), 20, { action: "Top-up via ABA" });

    expect(raw.customer.update).toHaveBeenCalledWith({
      where: { id: BigInt(7) },
      data: { creditBalance: { increment: 20 } },
    });
  });

  it("records the amount positive — a purchase adds credit", async () => {
    const { tx, created } = fakeTx(50);
    await topUpCustomerCreditTx(tx, BigInt(7), 20, { action: "Top-up via ABA" });

    expect((created[0] as { amount: number }).amount).toBe(20);
  });

  it("stamps balanceAfter from the post-update read, not from arithmetic", async () => {
    // The ledger's balanceAfter has to agree with what the customers row
    // actually holds, including any concurrent movement — reading it back is
    // the only way that stays true.
    const { tx, created } = fakeTx(70);
    await topUpCustomerCreditTx(tx, BigInt(7), 20, { action: "Top-up via ABA" });

    expect((created[0] as { balanceAfter: number }).balanceAfter).toBe(70);
  });

  it("attributes the entry to the payment that funded it", async () => {
    const { tx, created } = fakeTx(70);
    await topUpCustomerCreditTx(tx, BigInt(7), 20, {
      action: "Top-up via ABA",
      paymentId: BigInt(99),
    });

    expect((created[0] as { paymentId?: bigint }).paymentId).toBe(BigInt(99));
  });

  it("writes the action verbatim so the ledger never calls a purchase a refund", async () => {
    const { tx, created } = fakeTx(70);
    await topUpCustomerCreditTx(tx, BigInt(7), 20, { action: "Top-up via ABA" });

    expect((created[0] as { action: string }).action).toBe("Top-up via ABA");
  });
});

describe("debitCustomerCreditTx", () => {
  it("throws InsufficientCreditError, not a bare Error, when the balance guard matches nothing", async () => {
    // A caller that needs to tell "not enough credit" apart from any other
    // failure (settlePayment's split-booking fallback does exactly this)
    // has to catch by type, not by matching on `.message` — that's the
    // whole reason this class exists.
    const { tx } = fakeDebitTx(0, /* updateManyCount */ 0);

    await expect(
      debitCustomerCreditTx(tx, BigInt(7), 20, { action: "Booking payment — credit portion" }),
    ).rejects.toBeInstanceOf(InsufficientCreditError);
  });

  it("keeps the message byte-identical to before the class existed", async () => {
    // lib/core/bookings.ts still matches on this exact string
    // (`e.message === "Insufficient credit balance."`) — instanceof Error
    // plus this message is what keeps that caller working unmodified.
    const { tx } = fakeDebitTx(0, 0);

    await expect(
      debitCustomerCreditTx(tx, BigInt(7), 20, { action: "Booking payment — credit portion" }),
    ).rejects.toThrow("Insufficient credit balance.");
  });

  it("decrements the balance by the debited amount when the guard passes", async () => {
    const { tx, raw } = fakeDebitTx(30);
    await debitCustomerCreditTx(tx, BigInt(7), 20, { action: "Booking payment — credit portion" });

    expect(raw.customer.updateMany).toHaveBeenCalledWith({
      where: { id: BigInt(7), creditBalance: { gte: 20 } },
      data: { creditBalance: { decrement: 20 } },
    });
  });

  it("records the amount negative — a debit removes credit", async () => {
    const { tx, created } = fakeDebitTx(30);
    await debitCustomerCreditTx(tx, BigInt(7), 20, { action: "Booking payment — credit portion" });

    expect((created[0] as { amount: number }).amount).toBe(-20);
  });
});
