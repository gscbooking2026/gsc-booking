"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { hhmmTo12Hour } from "@/lib/time";
import { haptic } from "../_lib/telegram";
import { FlagIcon } from "./flag-icon";
import { UserAvatar } from "./user-avatar";
import type { VenueSummary } from "../_lib/types";

const LANGUAGE_CODES = ["EN", "KH"] as const;

/**
 * Home's full-bleed photo hero (docs/screens/GSC Mini App - Booking Flow.html,
 * screen 01) — icons, branch caption, and headline sit directly on the tinted
 * venue photo, unlike every other screen's flat-background `ScreenHeader`.
 * Only Home uses this; the welcome-back card overlaps its bottom edge from
 * the caller.
 */
export function HomeHeader({
  branch,
  name,
}: {
  branch: VenueSummary["branch"];
  name: string;
  photoUrl?: string | null;
}) {
  // Which flag/code the pill shows — real EN/KH copy switching is still an
  // open item (docs/DESIGN.md), no translated strings exist yet.
  const [languageIndex, setLanguageIndex] = useState(0);
  const [languageMenuOpen, setLanguageMenuOpen] = useState(false);
  const languageCode = LANGUAGE_CODES[languageIndex];

  return (
    <div className="relative h-72 w-full overflow-hidden">
      <Image
        src="/brand/photo-exterior-night.jpg"
        alt=""
        fill
        sizes="430px"
        className="object-cover"
        priority
      />
      <div className="absolute inset-0 bg-linear-to-b from-black/55 via-black/45 to-black/85" />

      <div className="relative flex h-full flex-col px-5 pt-5 pb-10">
        <div className="flex items-center justify-between">
          <div className="h-9 w-9 overflow-hidden rounded-xl">
            <Image
              src="/brand/logo-mark.png"
              alt="Grand Sports Center"
              width={36}
              height={36}
              className="h-full w-full object-cover"
            />
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <button
                onClick={() => {
                  haptic();
                  setLanguageMenuOpen((o) => !o);
                }}
                aria-label="Choose language"
                aria-expanded={languageMenuOpen}
                className="flex h-9 items-center gap-1.5 rounded-full border border-white/20 bg-black/30 px-3 text-[11px] font-bold text-white backdrop-blur-md"
              >
                <FlagIcon code={languageCode} className="h-4.5 w-4.5" />
                {languageCode}
              </button>

              {languageMenuOpen ? (
                <>
                  {/* Outside-click closer — sits under the menu, above the rest of the page. */}
                  <button
                    aria-hidden
                    tabIndex={-1}
                    onClick={() => setLanguageMenuOpen(false)}
                    className="fixed inset-0 z-10 cursor-default"
                  />
                  <div className="card-shadow-lg absolute right-0 top-full z-20 mt-2 min-w-27.5 overflow-hidden rounded-2xl border border-white/20 bg-black/40 backdrop-blur-md">
                    {LANGUAGE_CODES.map((code, i) => (
                      <button
                        key={code}
                        onClick={() => {
                          haptic();
                          setLanguageIndex(i);
                          setLanguageMenuOpen(false);
                        }}
                        className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] font-bold text-white ${
                          code === languageCode ? "bg-white/15" : ""
                        }`}
                      >
                        <FlagIcon code={code} className="h-4.5 w-4.5" />
                        {code}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
            <Link href="/me" onClick={() => haptic()} aria-label="My profile">
              <UserAvatar name={name} />
            </Link>
          </div>
        </div>

        <div className="mt-auto">
          <p className="text-[11px] font-bold uppercase tracking-wide text-white/75">
            {branch.name} · Open until {hhmmTo12Hour(branch.closeHour)}
          </p>
          <h1
            className="mt-1 inline-block -skew-x-3 text-[26px] leading-none uppercase text-white"
            style={{ fontFamily: "var(--font-display)" }}
          >
            BOOK A <span className="brand-gradient-text">COURT</span>
          </h1>
        </div>
      </div>
    </div>
  );
}
