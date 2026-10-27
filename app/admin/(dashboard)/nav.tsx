"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import {
  CalendarDays,
  LayoutGrid,
  MonitorPlay,
  Ticket,
  Users,
  Settings,
  LogOut,
  BarChart3,
} from "lucide-react";
import { filter, includes, map, some } from "lodash-es";
import { cn } from "@/lib/utils";
import type { AdminSession } from "@/lib/auth/admin-auth";
import { createClient } from "@/lib/supabase/client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export const NAV_ITEMS = [
  { href: "/admin/live-courts", label: "Live Courts", icon: LayoutGrid, permissions: ["bookings.manage"] },
  { href: "/admin/panel", label: "Panels", icon: MonitorPlay, permissions: ["settings.manage"] },
  { href: "/admin/bookings", label: "Bookings", icon: CalendarDays, permissions: ["bookings.manage"] },
  { href: "/admin/customers", label: "Customers", icon: Users, permissions: ["customers.manage"] },
  { href: "/admin/coupons", label: "Coupons", icon: Ticket, permissions: ["coupons.manage"] },
  { href: "/admin/reports", label: "Reports", icon: BarChart3, permissions: ["reports.view"] },
  { href: "/admin/settings", label: "Settings", icon: Settings, permissions: ["settings.manage", "users.manage"] },
];

/** Two-letter monogram for the collapsed rail, where the name itself doesn't fit. */
function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function DashboardNav({
  session,
  collapsed = false,
}: {
  session: AdminSession;
  /** Forces the icon-only rail at every breakpoint instead of just below
   *  1024px — for routes (Live Courts) whose content wants the 130px labels
   *  would otherwise take, even on desktop. */
  collapsed?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const visibleItems = filter(NAV_ITEMS, (item) => some(item.permissions, (p) => includes(session.permissions, p)));
  const profileActive = pathname === "/admin/profile";

  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  async function handleLogout() {
    setSigningOut(true);
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/admin/login");
    router.refresh();
  }

  return (
    // Below 1024px — an iPad in portrait, and anything narrower — the sidebar drops
    // its labels and becomes an icon rail, buying back 130px for the page itself.
    // Everything stays reachable: the icons keep their tooltips.
    //
    // Sticky at viewport height, and `self-start` so the flex row doesn't stretch it
    // to the page's full height instead — otherwise a long page (Live Courts runs to
    // several screens) scrolls Sign Out and the profile link off the top.
    <aside
      className={cn(
        "sticky top-0 flex h-screen w-[64px] shrink-0 flex-col self-start border-r border-[#E4E1DA] bg-white px-2 py-5",
        !collapsed && "lg:w-[200px] lg:px-4",
      )}
    >
      <div className={cn("mb-7 flex items-center justify-center gap-2.5", !collapsed && "lg:justify-start lg:px-1")}>
        <div className="h-[30px] w-[30px] shrink-0 overflow-hidden rounded-[8px]">
          <Image src="/brand/logo-mark.png" alt="" width={30} height={30} className="h-full w-full object-cover" />
        </div>
        <span
          className={cn("hidden text-[13px] uppercase", !collapsed && "lg:inline")}
          style={{ fontFamily: "var(--font-display)" }}
        >
          GSC Admin
        </span>
      </div>

      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto">
        {map(visibleItems, (item) => {
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              title={item.label}
              className={cn(
                "flex items-center justify-center gap-2.5 rounded-[10px] px-2 py-2.5 text-[13px] font-semibold uppercase tracking-[0.2px] text-[#6B685F]",
                !collapsed && "lg:justify-start lg:px-3",
                active && "brand-gradient-bg text-white",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={2.25} />
              <span className={cn("hidden", !collapsed && "lg:inline")}>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="mt-6 border-t border-[#E4E1DA] pt-4">
        <Link
          href="/admin/profile"
          title={`${session.displayName} · ${session.roleName}`}
          className={cn(
            "mb-3 flex items-center justify-center rounded-[10px] px-1 py-1.5 hover:bg-[#F5F6F8]",
            !collapsed && "lg:block",
            profileActive && "bg-[#F5F6F8]",
          )}
        >
          <span
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-full bg-[#EDE8FB] text-[11px] font-bold text-[#1E3FBF]",
              !collapsed && "lg:hidden",
            )}
          >
            {initials(session.displayName)}
          </span>
          <span className={cn("hidden min-w-0", !collapsed && "lg:block")}>
            <span className="block truncate text-[12px] font-semibold text-[#16151F]">{session.displayName}</span>
            <span className="block truncate text-[11px] text-[#8A8598]">{session.roleName}</span>
          </span>
        </Link>
        <button
          onClick={() => setConfirmingLogout(true)}
          title="Sign Out"
          className={cn(
            "flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-[10px] px-2 py-2.5 text-[13px] font-semibold text-[#6B685F] hover:bg-[#F5F6F8]",
            !collapsed && "lg:justify-start lg:px-3",
          )}
        >
          <LogOut className="h-4 w-4 shrink-0" strokeWidth={2.25} />
          <span className={cn("hidden", !collapsed && "lg:inline")}>Sign Out</span>
        </button>
      </div>

      {/* The rail is one click from Sign Out on every screen, so it's easy to hit
          while reaching for Settings above it — and coming back means logging in
          again. */}
      <AlertDialog open={confirmingLogout} onOpenChange={(open) => !open && setConfirmingLogout(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out?</AlertDialogTitle>
            <AlertDialogDescription>
              You&apos;ll need to sign in again to get back to the admin.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={signingOut}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleLogout} disabled={signingOut}>
              {signingOut ? "Signing out…" : "Sign Out"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  );
}
