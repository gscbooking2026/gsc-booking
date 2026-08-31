import { TableCell } from "@/components/ui/table";
import { dateToShortDate } from "@/lib/time";

/**
 * Who touched a record and when, in one column — every manage list pairs
 * created by/at and updated by/at, so they share a cell instead of spending four
 * columns on audit metadata.
 */
export function ActorCell({ name, at }: { name: string | null; at: string | null }) {
  return (
    <TableCell className="text-[#6B685F]">
      <div className="leading-tight">{name ?? "—"}</div>
      <div className="text-[12px] leading-tight text-[#8A8598]">{at ? dateToShortDate(at) : "—"}</div>
    </TableCell>
  );
}
