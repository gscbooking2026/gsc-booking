import { ChevronRight } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableSkeletonRows } from "../_components/table-skeleton";

/**
 * Fallback for every settings management page. They all share one layout —
 * breadcrumb header, count line and action buttons, filter bar, table — so a
 * single skeleton stands in for all of them until the client list mounts and
 * takes over with its own row skeletons.
 *
 * The Settings index itself has a different shape and overrides this from
 * `(index)/loading.tsx`.
 */
export default function SettingsManageLoading() {
  return (
    <div>
      {/* Mirrors SettingsPageHeader: breadcrumb line, then back button + title. */}
      <div className="mb-6">
        <div className="mb-2 flex items-center gap-1.5">
          <Skeleton className="h-3 w-14" />
          <ChevronRight className="h-3 w-3 text-[#D8D4CC]" />
          <Skeleton className="h-3 w-24" />
        </div>
        <div className="flex items-center gap-3">
          <Skeleton className="h-8 w-8 shrink-0 rounded-lg" />
          <Skeleton className="h-5.25 w-56" />
        </div>
      </div>

      <div className="mb-4 flex items-center justify-between">
        <Skeleton className="h-3.5 w-28" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-10 w-32 rounded-lg" />
          <Skeleton className="h-10 w-36 rounded-lg" />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E4E1DA] bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              {Array.from({ length: 6 }, (_, i) => (
                <TableHead key={i}>
                  <Skeleton className="h-3 w-16" />
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableSkeletonRows columns={6} rows={6} />
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
