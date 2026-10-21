/**
 * Customer changes create a new booking (2026-10-16): the old row is
 * cancelled and its replacement points back with `modifiedFromId`. Given a
 * customer's bookings, resolves any of them to the current booking of its
 * chain. Pure — callers pass rows they already loaded.
 */
export function chainLinks(rows: { id: bigint; modifiedFromId: bigint | null }[]) {
  const replacedBy = new Map<string, string>();
  for (const r of rows) {
    if (r.modifiedFromId != null) replacedBy.set(r.modifiedFromId.toString(), r.id.toString());
  }
  return {
    currentOf(id: string): string {
      let current = id;
      while (replacedBy.has(current)) current = replacedBy.get(current)!;
      return current;
    },
    isReplaced(id: string): boolean {
      return replacedBy.has(id);
    },
  };
}
