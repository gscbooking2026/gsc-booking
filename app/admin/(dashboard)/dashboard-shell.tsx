"use client";

import { usePathname } from "next/navigation";
import type { AdminSession } from "@/lib/auth/admin-auth";
import { cn } from "@/lib/utils";
import { DashboardNav } from "./nav";

/** Routes whose sidebar collapses to an icon-only rail at every breakpoint
 *  (not just below 1024px) and whose page is pinned to the viewport height
 *  instead of scrolling as a whole — currently just Live Courts, whose court
 *  grid wants the width full labels would take, and whose grid, New
 *  Bookings, and Upcoming Bookings panes are each their own
 *  internally-scrolling region (see live-courts-client) sized off 100vh. */
const RAIL_ROUTES = ["/admin/live-courts"];

/** A panel's live screen (/admin/panel/{id}/live) wants the same chrome: it fits
 *  itself to the viewport and must never scroll (docs/live-courts-panels). */
const PANEL_LIVE_ROUTE = /^\/admin\/panel\/[^/]+\/live\/?$/;

function isRailRoute(pathname: string) {
  return (
    RAIL_ROUTES.some((p) => pathname === p || pathname.startsWith(`${p}/`)) || PANEL_LIVE_ROUTE.test(pathname)
  );
}

/**
 * Picks the dashboard's chrome per route: a collapsed icon-only rail plus a
 * height-pinned page for the routes in `RAIL_ROUTES`, the full sidebar with a
 * normally-scrolling page for everything else. Split out from `layout.tsx` so
 * the choice can read `usePathname()` — the layout itself stays a server
 * component for the session check above it.
 */
export function DashboardShell({ session, children }: { session: AdminSession; children: React.ReactNode }) {
  const pathname = usePathname();
  const rail = isRailRoute(pathname);

  return (
    // h-screen + overflow-hidden (rather than min-h-screen) on rail routes: the
    // page itself never scrolls there — see RAIL_ROUTES above. `main` carries no
    // vertical padding for the same reason: padding here would sit outside those
    // regions' own height calc, pushing them past the viewport and clipping their
    // bottoms against this overflow-hidden instead of adding a spurious outer
    // scrollbar — the padding those regions want belongs inside their own scroll
    // containers, not on `main`. Horizontal padding is fine to keep either way:
    // it doesn't affect vertical sizing.
    <div className={cn("flex bg-[#F5F6F8] text-[#16151F]", rail ? "h-screen overflow-hidden" : "min-h-screen")}>
      <DashboardNav session={session} collapsed={rail} />
      {/* min-w-0 so wide children (tables, the availability grid) scroll inside their
          own container instead of stretching this flex item past the viewport — on an
          iPad that difference is the whole page sliding sideways. */}
      <main className={cn("min-w-0 flex-1 px-4 lg:px-8", !rail && "py-5 lg:py-7")}>{children}</main>
    </div>
  );
}
