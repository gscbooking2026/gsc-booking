import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hhmmToDate } from "@/lib/time";

export const slotBlockInputSchema = z.object({
  courtId: z.string().min(1, "Court is required"),
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
  hour: z.string().regex(/^\d{2}:(00|30)$/, "Blocks start on the hour or half hour"),
  reason: z.string().trim().max(255).optional(),
});

function toUtcDate(dateStr: string) {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

/** Blocks a single court/date/hour for maintenance. Fails if the slot is already booked. */
export async function blockSlot(input: z.infer<typeof slotBlockInputSchema>, createdById: bigint) {
  const courtId = BigInt(input.courtId);
  const slotDate = toUtcDate(input.slotDate);
  const hour = hhmmToDate(input.hour);

  const existingBooking = await prisma.bookingSlot.findFirst({
    where: { courtId, slotDate, hour, booking: { status: { in: ["pending", "unpaid", "paid", "completed"] } } },
  });
  if (existingBooking) {
    throw new Error("This slot is already booked and can't be blocked.");
  }

  try {
    return await prisma.courtSlotBlock.create({
      data: { courtId, slotDate, hour, reason: input.reason || null, createdBy: createdById },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new Error("This slot is already blocked.");
    }
    throw e;
  }
}

/** Unblocks a single court/date/hour. No-op if it wasn't blocked. */
export async function unblockSlot(courtId: bigint, slotDate: Date, hour: Date) {
  await prisma.courtSlotBlock.deleteMany({ where: { courtId, slotDate, hour } });
}
