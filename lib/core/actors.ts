import { filter, find, flatMap, map } from "lodash-es";
import { prisma } from "@/lib/prisma";

/** Resolves each row's `createdBy` / `updatedBy` user ids into display names —
 * there are no Prisma relations on those columns (bare id columns), so this
 * batches one lookup across all rows instead of a query per row. */
export async function withActorNames<T extends { createdBy: bigint | null; updatedBy?: bigint | null }>(
  rows: T[],
): Promise<(T & { createdByName: string | null; updatedByName: string | null })[]> {
  const ids = [
    ...new Set(
      filter(flatMap(rows, (r) => [r.createdBy, r.updatedBy ?? null]), (v): v is bigint => v != null),
    ),
  ];
  const users = ids.length
    ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const nameOf = (id: bigint | null | undefined) =>
    id ? (find(users, (u) => u.id === id)?.name ?? null) : null;
  return map(rows, (r) => ({ ...r, createdByName: nameOf(r.createdBy), updatedByName: nameOf(r.updatedBy) }));
}
