import { Skeleton } from "@/components/ui/skeleton";

/**
 * The Settings index counts every entity it links to before it can render, so it
 * is the slowest server page in the admin. A card-shaped skeleton keeps the
 * layout in place instead of dropping to the dashboard-wide spinner.
 */
export default function SettingsLoading() {
  return (
    <div className="space-y-8">
      <h1 className="text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
        Settings
      </h1>
      {[3, 1, 2].map((cards, group) => (
        <div key={group}>
          <Skeleton className="mb-3 h-4 w-32" />
          <div className="flex flex-wrap gap-4">
            {Array.from({ length: cards }, (_, i) => (
              <div
                key={i}
                className="flex h-[150px] w-[170px] flex-col justify-between rounded-xl border border-[#E4E1DA] bg-white p-4"
              >
                <div className="space-y-2">
                  <Skeleton className="h-3.5 w-24" />
                  <Skeleton className="h-2.5 w-full" />
                  <Skeleton className="h-2.5 w-2/3" />
                </div>
                <div className="flex items-end justify-between gap-2">
                  <Skeleton className="h-6 w-6 rounded" />
                  <Skeleton className="h-8 w-10 rounded-lg" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
