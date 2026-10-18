import { z } from "zod";
import { find } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { WALKIN_CUSTOMER_UUID } from "@/lib/walkin";
import { phoneDigits } from "@/lib/phone";
import type { Prisma } from "@prisma/client";

export const CUSTOMER_STATUSES = ["active", "inactive", "blocked"] as const;
export const CUSTOMER_GENDERS = ["male", "female", "other"] as const;

/** Shortest digit run treated as a phone search — fewer would match half the
 *  customer list on any name that happens to carry a number. */
const MIN_PHONE_SEARCH_DIGITS = 3;

export async function searchCustomers(query: string) {
  // Name OR phone (2026-10-07): on a phone call the number is the one thing
  // staff are sure of. Phone is free text, so it is matched on digits only.
  const digits = phoneDigits(query);
  const phoneIds =
    digits.length >= MIN_PHONE_SEARCH_DIGITS
      ? await prisma.$queryRaw<{ id: bigint }[]>`
          SELECT id FROM customers
          WHERE regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') LIKE ${`%${digits}%`}
          LIMIT 20`
      : [];
  const customers = await prisma.customer.findMany({
    where: query
      ? {
          OR: [
            { name: { contains: query, mode: "insensitive" } },
            { id: { in: phoneIds.map((r) => r.id) } },
          ],
        }
      : undefined,
    orderBy: { name: "asc" },
    take: 20,
  });
  // The walk-in placeholder is the default pick in the walk-in drawer, so an
  // unfiltered list must carry it even when 20 names sort ahead of it.
  if (query || find(customers, (c) => c.uuid === WALKIN_CUSTOMER_UUID)) return customers;
  const walkin = await prisma.customer.findFirst({ where: { uuid: WALKIN_CUSTOMER_UUID } });
  return walkin ? [walkin, ...customers] : customers;
}

export async function listCustomers() {
  const customers = await prisma.customer.findMany({
    orderBy: { updatedAt: "desc" },
    include: { _count: { select: { bookings: { where: { modifiedTo: { is: null } } } } } },
  });
  return withActorNames(customers);
}

/** Blank optional text fields arrive from the form as "" — store null, so
 *  "never filled in" and "cleared" are the same absent value in the database. */
const optionalText = (max = 255) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

export const customerInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  username: optionalText(),
  telegramId: optionalText(),
  phone: optionalText(),
  email: z.union([z.literal(""), z.email("Enter a valid email")]).optional().nullable(),
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .optional()
    .nullable()
    .or(z.literal("")),
  gender: z.enum(CUSTOMER_GENDERS).optional().nullable().or(z.literal("")),
  address: optionalText(1000),
  emergencyContactName: optionalText(),
  emergencyContactPhone: optionalText(),
  internalNote: optionalText(1000),
  status: z.enum(CUSTOMER_STATUSES).optional(),
});

export type CustomerInput = z.infer<typeof customerInputSchema>;

/** Date-only column: anchor at UTC midnight so a birthday never shifts a day
 *  when the server and the counter sit in different timezones. */
function toDateOnly(value: string | null | undefined) {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

function toData(input: CustomerInput) {
  return {
    name: input.name,
    username: input.username ?? null,
    telegramId: input.telegramId ?? null,
    phone: input.phone ?? null,
    email: input.email || null,
    dateOfBirth: toDateOnly(input.dateOfBirth),
    gender: input.gender || null,
    address: input.address ?? null,
    emergencyContactName: input.emergencyContactName ?? null,
    emergencyContactPhone: input.emergencyContactPhone ?? null,
    internalNote: input.internalNote || null,
    status: input.status ?? "active",
  };
}

export function createCustomer(input: CustomerInput, createdBy: bigint) {
  return prisma.customer.create({
    data: { ...toData(input), creditBalance: 0, isActive: true, createdBy },
  });
}

/** Credit balance is deliberately absent — it only ever moves through the
 *  ledger in adjustCustomerCredit, never by editing the profile. */
export function updateCustomer(id: bigint, input: CustomerInput, updatedBy: bigint) {
  return prisma.customer.update({ where: { id }, data: { ...toData(input), updatedBy } });
}

/** The booking a ledger row belongs to, shown beside it (2026-10-01): the
 *  row's own booking, else the booking behind its payment — an ABA payment
 *  credited back (hold expired, change unavailable) is linked only through
 *  its payment. Null for a top-up or adjustment. */
export function ledgerBookingNo(entry: {
  booking: { no: string } | null;
  payment: { booking: { no: string } | null } | null;
}): string | null {
  return entry.booking?.no ?? entry.payment?.booking?.no ?? null;
}

export async function getCustomerLedger(customerId: bigint) {
  const [customer, rows] = await Promise.all([
    prisma.customer.findUniqueOrThrow({
      where: { id: customerId },
      include: { _count: { select: { bookings: { where: { modifiedTo: { is: null } } } } } },
    }),
    prisma.creditHistoryLog.findMany({
      where: { customerId },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        booking: { select: { no: true } },
        payment: { select: { booking: { select: { no: true } } } },
      },
    }),
  ]);
  const entries = rows.map(({ booking, payment, ...entry }) => ({
    ...entry,
    bookingNo: ledgerBookingNo({ booking, payment }),
  }));
  return { customer, entries };
}

export const creditAdjustmentInputSchema = z.object({
  adjustmentTypeId: z.string().min(1, "Reason is required"),
  amount: z.coerce.number().refine((n) => n !== 0, "Amount can't be zero"),
  internalNote: z.string().trim().max(2000).nullish(),
});

/**
 * The specific, named business outcome of `debitCustomerCreditTx`'s balance
 * guard losing — as opposed to any other failure inside that function (a
 * Prisma error from the re-read, a validation failure writing the ledger
 * row, etc). A caller that only wants to catch "not enough credit" and treat
 * everything else as a real failure needs `instanceof`, not a string match
 * on `.message` — a future reword of the message would otherwise silently
 * make that match stop firing, in money code, with nothing failing to say
 * so. The message text itself is unchanged from before this class existed
 * (`lib/core/bookings.ts` still matches on it verbatim), so this is purely
 * additive.
 */
export class InsufficientCreditError extends Error {
  constructor() {
    super("Insufficient credit balance.");
    this.name = "InsufficientCreditError";
  }
}

/**
 * Debits credit inside a caller-owned transaction — the conditional-update
 * guard `adjustCustomerCredit` uses for a manual deduction, factored out so a
 * booking's payment debit can run in the same transaction as the booking
 * insert itself (both commit or both roll back; a race can't leave a
 * negative balance either way). Throws `InsufficientCreditError` on
 * insufficient balance — callers map it to whatever status code fits their
 * surface, or catch it specifically to distinguish it from any other failure.
 */
export async function debitCustomerCreditTx(
  tx: Prisma.TransactionClient,
  customerId: bigint,
  amount: number,
  info: { action: string; bookingId?: bigint; internalNote?: string | null },
) {
  const debited = await tx.customer.updateMany({
    where: { id: customerId, creditBalance: { gte: amount } },
    data: { creditBalance: { decrement: amount } },
  });
  if (debited.count === 0) {
    throw new InsufficientCreditError();
  }

  const updated = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });

  return tx.creditHistoryLog.create({
    data: {
      customerId,
      bookingId: info.bookingId,
      amount: -amount,
      balanceAfter: updated.creditBalance,
      action: info.action,
      internalNote: info.internalNote ?? null,
    },
  });
}

/**
 * Credits an amount back inside a caller-owned transaction — the mirror of
 * `debitCustomerCreditTx`, so a cancellation's refund commits or rolls back
 * with the cancellation itself rather than as a second, separately-failable
 * write.
 *
 * No balance guard here, unlike the debit: a credit can never drive the
 * balance negative, so there is no race to lose. The ledger row stays the
 * source of truth and `creditBalance` the cache kept in step with it.
 */
export async function refundCustomerCreditTx(
  tx: Prisma.TransactionClient,
  customerId: bigint,
  amount: number,
  info: { action: string; bookingId?: bigint; internalNote?: string | null },
) {
  await tx.customer.update({
    where: { id: customerId },
    data: { creditBalance: { increment: amount } },
  });

  const updated = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });

  return tx.creditHistoryLog.create({
    data: {
      customerId,
      bookingId: info.bookingId,
      amount,
      balanceAfter: updated.creditBalance,
      action: info.action,
      internalNote: info.internalNote ?? null,
    },
  });
}

/**
 * Credits a purchased top-up inside a caller-owned transaction — the third
 * sibling of `debitCustomerCreditTx` and `refundCustomerCreditTx`.
 *
 * Mechanically identical to the refund, and deliberately not merged with it:
 * `credit_history_logs` is append-only and is what the customer-credit report
 * reads, so a purchase recorded under a refund's action would misstate the
 * business permanently. The distinction is the ledger's whole job.
 *
 * Like the refund and unlike the debit there is no balance guard — adding
 * credit can never drive a balance negative, so there is no race to lose.
 */
export async function topUpCustomerCreditTx(
  tx: Prisma.TransactionClient,
  customerId: bigint,
  amount: number,
  info: { action: string; paymentId?: bigint; internalNote?: string | null },
) {
  await tx.customer.update({
    where: { id: customerId },
    data: { creditBalance: { increment: amount } },
  });

  const updated = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });

  return tx.creditHistoryLog.create({
    data: {
      customerId,
      paymentId: info.paymentId,
      amount,
      balanceAfter: updated.creditBalance,
      action: info.action,
      internalNote: info.internalNote ?? null,
    },
  });
}

/**
 * Manual admin adjustment — the append-only ledger is the source of truth
 * (per premise #1); customers.credit_balance is a materialized cache kept in
 * sync inside the same transaction so it can never drift from the log.
 */
export async function adjustCustomerCredit(
  customerId: bigint,
  input: z.infer<typeof creditAdjustmentInputSchema>,
) {
  return prisma.$transaction(async (tx) => {
    const adjustmentType = await tx.taxonomy.findUniqueOrThrow({ where: { id: BigInt(input.adjustmentTypeId) } });

    if (input.amount < 0) {
      const debited = await tx.customer.updateMany({
        where: { id: customerId, creditBalance: { gte: -input.amount } },
        data: { creditBalance: { increment: input.amount } },
      });
      if (debited.count === 0) {
        throw new Error("Insufficient credit balance for this deduction.");
      }
    } else {
      await tx.customer.update({ where: { id: customerId }, data: { creditBalance: { increment: input.amount } } });
    }

    const updated = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });

    return tx.creditHistoryLog.create({
      data: {
        customerId,
        amount: input.amount,
        balanceAfter: updated.creditBalance,
        action: adjustmentType.name,
        internalNote: input.internalNote || null,
      },
    });
  });
}
