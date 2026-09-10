"use client";

import { usePathname } from "next/navigation";
import type { AdminSession } from "@/lib/auth/admin-auth";
import { DashboardNav } from "./nav";
import { TopBarNav } from "./top-bar-nav";

/** Routes that trade the sidebar for a slim top bar so their content can run
 *  full width — currently just Live Courts, whose court grid wants the
 *  200px the sidebar would otherwise take. */
const FULL_WIDTH_ROUTES = ["/admin/live-courts"];

function isFullWidth(pathname: string) {
  return FULL_WIDTH_ROUTES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Picks the dashboard's chrome per route: the sidebar for everything, a top
 * bar for the routes in `FULL_WIDTH_ROUTES`. Split out from `layout.tsx` so
 * the choice can read `usePathname()` — the layout itself stays a server
 * component for the session check above it.
 */
export function DashboardShell({ session, children }: { session: AdminSession; children: React.ReactNode }) {
  const pathname = usePathname();

  if (isFullWidth(pathname)) {
    return (
      // h-screen + overflow-hidden rather than min-h-screen: the page itself
      // never scrolls here — Live Courts, New Bookings, and Upcoming Bookings
      // are each their own internally-scrolling region (see live-courts-client),
      // sized off 100vh. `main` carries no vertical padding for the same
      // reason: padding here would sit outside those regions' own height
      // calc, pushing them past the viewport and clipping their bottoms
      // against this overflow-hidden instead of adding a spurious outer
      // scrollbar — the padding those regions want belongs inside their own
      // scroll containers, not on `main`. Horizontal padding is fine to keep
      // here: it doesn't affect vertical sizing.
      <div className="h-screen overflow-hidden bg-[#F5F6F8] text-[#16151F]">
        <TopBarNav session={session} />
        <main className="px-4 lg:px-8">{children}</main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#F5F6F8] text-[#16151F]">
      <DashboardNav session={session} />
      {/* min-w-0 so wide children (tables, the availability grid) scroll inside their
          own container instead of stretching this flex item past the viewport — on an
          iPad that difference is the whole page sliding sideways. */}
      <main className="min-w-0 flex-1 px-4 py-5 lg:px-8 lg:py-7">{children}</main>
    </div>
  );
}
