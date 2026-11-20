import { prisma } from "@/lib/prisma";
import { dateToHHMM } from "@/lib/time";
import { readBranchBanner } from "@/lib/branch-images";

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

  const courtTypes = await prisma.courtType.findMany({
    where: { deletedAt: null, isActive: true },
    orderBy: { name: "asc" },
    include: {
      _count: {
        select: {
          courts: { where: { branchId: branch.id, isActive: true, deletedAt: null, status: "active" } },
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
    sports: courtTypes
      .filter((courtType) => courtType._count.courts > 0)
      .map((courtType) => ({
        id: courtType.id.toString(),
        name: courtType.name,
        courtCount: courtType._count.courts,
      })),
  };
}

/** All active branches for Home's location grid — unlike getCustomerVenueSummary,
 *  this doesn't assume there's only one. */
export async function getCustomerBranches() {
  const branches = await prisma.branch.findMany({
    where: { isActive: true, deletedAt: null },
    orderBy: { name: "asc" },
    include: {
      _count: {
        select: { courts: { where: { isActive: true, deletedAt: null, status: "active" } } },
      },
    },
  });

  return branches.map((branch) => ({
    id: branch.id.toString(),
    name: branch.name,
    address: branch.address,
    openHour: dateToHHMM(branch.openHour),
    closeHour: dateToHHMM(branch.closeHour),
    courtCount: branch._count.courts,
    // The branch's banner (Settings › Branches); null → Home keeps its stock photo.
    bannerUrl: readBranchBanner(branch.banner)?.url ?? null,
  }));
}
