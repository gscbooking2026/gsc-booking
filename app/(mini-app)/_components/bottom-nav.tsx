"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Calendar, Home } from "lucide-react";
import { useI18n } from "../_i18n/provider";
import type { TextKey } from "../_i18n/types";
import { haptic } from "../_lib/telegram";

/** Home / Bookings — booking is reached via Home's branch cards instead of
 *  a nav item (docs/DESIGN.md → Layout & Components describes a 3-item bar
 *  with an elevated Book FAB; dropped here per explicit direction). */
const ITEMS = [
  { href: "/", labelKey: "nav.home" satisfies TextKey, icon: Home },
  { href: "/bookings", labelKey: "nav.bookings" satisfies TextKey, icon: Calendar },
] as const;

export function BottomNav() {
  const pathname = usePathname();
  const { t } = useI18n();

  // Only Home and My Bookings show the bar (docs/screens/GSC Mini App -
  // Booking Flow.html) — every Book-flow screen (2-6) hides it.
  if (!ITEMS.some((item) => item.href === pathname)) return null;

  return (
    <nav className="sticky bottom-0 border-t border-[#E1DDD3] bg-white px-5 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
      <ul className="flex items-center justify-between">
        {ITEMS.map((item) => {
          const isActive = pathname === item.href;
          return (
            <li key={item.href} className="flex-1 text-center">
              <Link
                href={item.href}
                onClick={() => haptic()}
                className={`flex min-h-11 flex-col items-center justify-center gap-0.5 text-[10.5px] font-bold uppercase tracking-wide km:leading-normal ${
                  isActive ? "text-brand-blue" : "text-[#6B685F]"
                }`}
              >
                <item.icon className="h-4.5 w-4.5" strokeWidth={2.25} />
                {t(item.labelKey)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
