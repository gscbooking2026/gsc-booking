import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { hhmmToDate } from "@/lib/time";
import { withActorNames } from "@/lib/core/actors";

export const branchInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(255),
  address: z.string().trim().max(255).optional().nullable(),
  openHour: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM"),
  closeHour: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM"),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  // A numeric chat id (groups are negative, e.g. -1001234567890) or a public
  // @channel username — the two forms the Bot API accepts as chat_id.
  bookingUpdateChatId: z
    .string()
    .trim()
    .regex(/^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/, "Use a chat ID like -1001234567890 or @channelname")
    .optional()
    .nullable()
    .or(z.literal("")),
  isActive: z.boolean().optional(),
});

type BranchInput = z.infer<typeof branchInputSchema>;

function toData(input: BranchInput) {
  return {
    name: input.name,
    address: input.address ?? null,
    openHour: hhmmToDate(input.openHour),
    closeHour: hhmmToDate(input.closeHour),
    internalNote: input.internalNote || null,
    bookingUpdateChatId: input.bookingUpdateChatId || null,
    isActive: input.isActive ?? true,
  };
}

export async function listBranches() {
  const branches = await prisma.branch.findMany({
    where: { deletedAt: null },
    orderBy: { name: "asc" },
    include: { _count: { select: { courts: true } } },
  });
  return withActorNames(branches);
}

export function countBranches() {
  return prisma.branch.count({ where: { deletedAt: null } });
}

export function listDeletedBranches() {
  return prisma.branch.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    include: { _count: { select: { courts: true } } },
  });
}

export function createBranch(input: BranchInput, createdBy: bigint) {
  return prisma.branch.create({ data: { ...toData(input), createdBy } });
}

export function updateBranch(id: bigint, input: BranchInput, updatedBy: bigint) {
  return prisma.branch.update({ where: { id }, data: { ...toData(input), updatedBy } });
}

export function deleteBranch(id: bigint) {
  return prisma.branch.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreBranch(id: bigint) {
  return prisma.branch.update({ where: { id }, data: { deletedAt: null } });
}
