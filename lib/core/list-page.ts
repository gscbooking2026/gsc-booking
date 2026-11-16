import { z } from "zod";

/*
 * Shared by the Settings lists the database pages (2026-11-02), modelled on the
 * Bookings list: each list's query is these fields plus its own `status` chips
 * and `sort` keys, and a route answers in paged mode only when `limit` is sent —
 * without it the route stays the full list its pickers elsewhere ask for.
 */

export const listPageQueryFields = {
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
  q: z.string().trim().max(100).default(""),
  dir: z.enum(["asc", "desc"]).default("desc"),
};

/** `contains`, ignoring case — what the browser search did. */
export function containsInsensitive(q: string) {
  return { contains: q, mode: "insensitive" as const };
}

/**
 * Sorts rows on a value Prisma can't order by (a count, a span of slots, a
 * relation's first row). Settings lists are a few dozen rows, so every match's
 * value is read and the page cut here. Empty values go last in both directions
 * and ties keep the incoming order, as the browser sort did.
 */
export function sortByValue<T>(
  rows: T[],
  valueOf: (row: T) => string | number | null | undefined,
  dir: "asc" | "desc",
): T[] {
  const flip = dir === "desc" ? -1 : 1;
  const decorated = rows.map((row, index) => {
    const value = valueOf(row);
    return { row, index, value: value === undefined || value === "" ? null : value };
  });
  decorated.sort((a, b) => {
    if (a.value === null || b.value === null) {
      if (a.value === b.value) return a.index - b.index;
      return a.value === null ? 1 : -1;
    }
    const diff =
      typeof a.value === "string" && typeof b.value === "string"
        ? a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: "base" })
        : Number(a.value) - Number(b.value);
    return diff === 0 ? a.index - b.index : diff * flip;
  });
  return decorated.map((d) => d.row);
}

/** Loads a page of ids with `load` and puts the rows back in the ids' order. */
export async function loadInOrder<T extends { id: bigint }>(
  ids: bigint[],
  load: (ids: bigint[]) => Promise<T[]>,
): Promise<T[]> {
  if (ids.length === 0) return [];
  const byId = new Map((await load(ids)).map((r) => [r.id, r]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}
