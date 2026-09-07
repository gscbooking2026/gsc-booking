import { prisma } from "@/lib/prisma";
import { dateToHHMM } from "@/lib/time";

/**
 * What Home needs to introduce the venue: the branch the Mini App books
 * against and how many courts exist per sport. The product is single-branch
 * today (see prisma/seed-sample.ts), so "the" branch is just the first active
 * one — there's no branch switcher in the mockup to build against yet.
 */
export async function getCustomerVenueSummary() {
  const branch = await prisma.branch.findFirst({
    where: { isActive: true, deletedAt: null },
    orderBy: { id: "asc" },
  });
  if (!branch) return null;

  const games = await prisma.game.findMany({
    where: { deletedAt: null, isActive: true },
    orderBy: { name: "asc" },
    include: {
      _count: {
        select: {
          courts: {
            where: {
              isActive: true,
              court: { branchId: branch.id, isActive: true, deletedAt: null, status: "active" },
            },
          },
        },
      },
    },
  });

  return {
    branch: {
      id: branch.id.toString(),
      name: branch.name,
      address: branch.address,
      openHour: dateToHHMM(branch.openHour),
      closeHour: dateToHHMM(branch.closeHour),
    },
    sports: games
      .filter((game) => game._count.courts > 0)
      .map((game) => ({
        id: game.id.toString(),
        name: game.name,
        courtCount: game._count.courts,
      })),
  };
}
