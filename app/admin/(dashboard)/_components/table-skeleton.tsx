import { TableCell, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";

/** Placeholder rows shown in a TableBody while its data is loading. */
export function TableSkeletonRows({ columns, rows = 5 }: { columns: number; rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <TableRow key={r}>
          {Array.from({ length: columns }, (_, c) => (
            <TableCell key={c}>
              <Skeleton className="h-4" style={{ width: `${55 + ((r * 7 + c * 13) % 35)}%` }} />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

/**
 * Placeholder for the "N items" count line while loading. Its call sites sit
 * inside a <p>, which can't legally contain Skeleton's <div> — an inline
 * <span> with the same pulse animation keeps the markup valid.
 */
export function ListCountSkeleton() {
  return <span className="inline-block h-[13px] w-28 animate-pulse rounded-md bg-[#E4E1DA] align-middle" />;
}

/**
 * Inline placeholder for text that lives inside a <p>, <h2> or similar phrasing
 * context, where Skeleton's <div> would be invalid markup.
 */
export function TextSkeleton({ className = "h-[13px] w-28" }: { className?: string }) {
  return <span className={`inline-block animate-pulse rounded-md bg-[#E4E1DA] align-middle ${className}`} />;
}

/**
 * Placeholders for a row of choices (segmented control, checkbox list) whose
 * options are still loading. Without it those controls render as "no options",
 * which reads as "nothing configured" rather than "not loaded yet".
 */
export function OptionsSkeleton({ count = 3, className = "" }: { count?: number; className?: string }) {
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="h-7" style={{ width: `${70 + ((i * 23) % 50)}px` }} />
      ))}
    </div>
  );
}

/** Placeholder grid for the hour pickers, which are a fixed two-column list. */
export function HourGridSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-6 w-full" />
      ))}
    </>
  );
}
