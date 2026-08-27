import { z } from "zod";
import { map } from "lodash-es";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { dateToHHMM } from "@/lib/time";

export const COURT_STATUSES = ["active", "maintenance"] as const;

export const courtInputSchema = z.object({
  branchId: z.string().min(1, "Branch is required"),
  courtTypeId: z.string().min(1, "Court type is required"),
  code: z.string().trim().min(1, "Code is required").max(255),
  maxPeople: z.coerce.number().int().positive().optional().nullable(),
  internalNote: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(COURT_STATUSES),
  isActive: z.boolean().optional(),
  // A court supports exactly one game. Still stored through the CourtGame join
  // table, which keeps the door open if a court ever needs several again.
  gameId: z.string().min(1, "Game is required"),
});

type CourtInput = z.infer<typeof courtInputSchema>;

/** A court is open whenever its court type is, so the hours shown on a court row
 *  are the outer span of that type's open slots — same summary as the Court Types
 *  list. Open hours can be split across the day, so this isn't a promise that every
 *  hour in between is open. */
function availableHours(slots: { hour: Date }[]) {
  const hours = map(slots, (s) => dateToHHMM(s.hour)).sort();
  return hours.length > 0 ? { from: hours[0], to: hours[hours.length - 1] } : null;
}

const openSlotsInclude = {
  courtType: { include: { slots: { where: { status: "open" }, select: { hour: true } } } },
} as const;

export async function listCourts() {
  const courts = await prisma.court.findMany({
    where: { deletedAt: null },
    orderBy: [{ branch: { name: "asc" } }, { code: "asc" }],
    include: { branch: true, ...openSlotsInclude, games: { include: { game: true } } },
  });
  const summarized = map(courts, ({ courtType: { slots, ...courtType }, ...court }) => ({
    ...court,
    courtType,
    availableHours: availableHours(slots),
  }));
  return withActorNames(summarized);
}

export function countCourts() {
  return prisma.court.count({ where: { deletedAt: null } });
}

export function listDeletedCourts() {
  return prisma.court.findMany({
    where: { deletedAt: { not: null } },
    orderBy: { deletedAt: "desc" },
    include: { branch: true, courtType: true, games: { include: { game: true } } },
  });
}

export async function createCourt(input: CourtInput, createdBy: bigint) {
  const { gameId, ...rest } = input;
  return prisma.court.create({
    data: {
      branchId: BigInt(rest.branchId),
      courtTypeId: BigInt(rest.courtTypeId),
      code: rest.code,
      maxPeople: rest.maxPeople ?? null,
      internalNote: rest.internalNote || null,
      status: rest.status,
      isActive: rest.isActive ?? true,
      createdBy,
      games: { create: [{ gameId: BigInt(gameId), isActive: true }] },
    },
    include: { branch: true, courtType: true, games: { include: { game: true } } },
  });
}

export async function updateCourt(id: bigint, input: CourtInput, updatedBy: bigint) {
  const { gameId, ...rest } = input;
  return prisma.$transaction(async (tx) => {
    await tx.courtGame.deleteMany({ where: { courtId: id } });
    return tx.court.update({
      where: { id },
      data: {
        branchId: BigInt(rest.branchId),
        courtTypeId: BigInt(rest.courtTypeId),
        code: rest.code,
        maxPeople: rest.maxPeople ?? null,
        internalNote: rest.internalNote || null,
        status: rest.status,
        isActive: rest.isActive ?? true,
        updatedBy,
        games: { create: [{ gameId: BigInt(gameId), isActive: true }] },
      },
      include: { branch: true, courtType: true, games: { include: { game: true } } },
    });
  });
}

export function deleteCourt(id: bigint) {
  return prisma.court.update({ where: { id }, data: { deletedAt: new Date() } });
}

export function restoreCourt(id: bigint) {
  return prisma.court.update({ where: { id }, data: { deletedAt: null } });
}
