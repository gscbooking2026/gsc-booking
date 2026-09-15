import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { topUpCustomerCreditTx } from "./customers";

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
