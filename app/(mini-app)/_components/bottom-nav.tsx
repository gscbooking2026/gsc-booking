"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { haptic } from "../_lib/telegram";

/** 3 items, with Book elevated and given the primary-action treatment
 *  (docs/DESIGN.md → Layout & Components). */
const ITEMS = [
  { href: "/", label: "Home" },
  { href: "/book", label: "Book" },
  { href: "/bookings", label: "My Bookings" },
] as const;

export function BottomNav() {
  const pathname = usePathname();

  return (
    <nav className="sticky bottom-0 border-t border-[#E4E1DA] bg-white px-5 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
      <ul className="flex items-end justify-between">
        {ITEMS.map((item) => {
          const isBook = item.href === "/book";
          const isActive = pathname === item.href;
          return (
            <li key={item.href} className="flex-1 text-center">
              <Link
                href={item.href}
                onClick={() => haptic()}
                className={
                  isBook
                    ? "brand-gradient-bg mx-auto -mt-6 flex h-14 w-14 items-center justify-center rounded-full text-[11px] uppercase text-white shadow-[0_10px_24px_-8px_rgba(30,63,191,0.5)]"
                    : `flex min-h-11 items-center justify-center text-[11.5px] font-bold ${
                        isActive ? "text-[#1E3FBF]" : "text-[#6B685F]"
                      }`
                }
                style={isBook ? { fontFamily: "var(--font-display)" } : undefined}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
