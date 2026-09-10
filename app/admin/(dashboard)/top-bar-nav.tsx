"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { filter, includes, map, some } from "lodash-es";
import { cn } from "@/lib/utils";
import type { AdminSession } from "@/lib/auth/admin-auth";
import { createClient } from "@/lib/supabase/client";
import { NAV_ITEMS } from "./nav";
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

/** Two-letter monogram, same fallback the sidebar avatar uses. */
function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/**
 * The sidebar's horizontal counterpart, used only for Live Courts (see
 * `FULL_WIDTH_ROUTES` in `dashboard-shell.tsx`) — same nav items, same
 * permission filtering, same sign-out flow, laid out as a slim dark bar so
 * the court grid below it can run full width instead of losing 200px to a
 * rail.
 */
export function TopBarNav({ session }: { session: AdminSession }) {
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
    <header className="sticky top-0 z-30 flex h-14 items-center gap-6 border-b border-black/10 bg-[#16151F] px-4 lg:px-8">
      <div className="flex shrink-0 items-center gap-2.5">
        <div className="h-[26px] w-[26px] shrink-0 overflow-hidden rounded-[7px]">
          <Image src="/brand/logo-mark.png" alt="" width={26} height={26} className="h-full w-full object-cover" />
        </div>
        <span className="text-[12px] uppercase text-white" style={{ fontFamily: "var(--font-display)" }}>
          GSC Admin
        </span>
      </div>

      <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {map(visibleItems, (item) => {
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-[10px] px-3 py-2 text-[12.5px] font-semibold uppercase tracking-[0.2px] text-[#B8B6C2]",
                active && "brand-gradient-bg text-white",
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2.25} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="flex shrink-0 items-center gap-1.5">
        <Link
          href="/admin/profile"
          title={`${session.displayName} · ${session.roleName}`}
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-full bg-[#EDE8FB] text-[11px] font-bold text-[#1E3FBF]",
            profileActive && "ring-2 ring-white/40",
          )}
        >
          {initials(session.displayName)}
        </Link>
        <button
          onClick={() => setConfirmingLogout(true)}
          title="Sign Out"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[#B8B6C2] hover:bg-white/10 hover:text-white"
        >
          <LogOut className="h-4 w-4" strokeWidth={2.25} />
        </button>
      </div>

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
    </header>
  );
}
