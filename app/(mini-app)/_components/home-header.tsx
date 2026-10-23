"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { hhmmTo12Hour } from "@/lib/time";
import { HeadingText } from "../_i18n/heading-text";
import { useI18n } from "../_i18n/provider";
import { LANGS, type Lang } from "../_i18n/types";
import { haptic } from "../_lib/telegram";
import { FlagIcon } from "./flag-icon";
import { UserAvatar } from "./user-avatar";
import type { VenueSummary } from "../_lib/types";

/** What the pill shows: "KH" is display only, the locale is "km". */
const pillCode = (lang: Lang) => (lang === "km" ? "KH" : "EN");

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
  photoUrl,
}: {
  branch: VenueSummary["branch"];
  name: string;
  photoUrl?: string | null;
}) {
  const { lang, setLang, t, heading } = useI18n();
  const [languageMenuOpen, setLanguageMenuOpen] = useState(false);
  const languageCode = pillCode(lang);
  const title = heading("home.title");

  return (
    <div className="relative h-60 w-full overflow-hidden">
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
        <div className="flex items-center justify-end">
          <div className="flex items-center gap-2">
            <div className="relative">
              <button
                onClick={() => {
                  haptic();
                  setLanguageMenuOpen((o) => !o);
                }}
                aria-label={t("home.chooseLanguage")}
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
                    {LANGS.map((option) => (
                      <button
                        key={option}
                        onClick={() => {
                          haptic();
                          setLang(option);
                          setLanguageMenuOpen(false);
                        }}
                        className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] font-bold text-white ${
                          option === lang ? "bg-white/15" : ""
                        }`}
                      >
                        <FlagIcon code={pillCode(option)} className="h-4.5 w-4.5" />
                        {pillCode(option)}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
            <Link href="/me" onClick={() => haptic()} aria-label={t("home.myProfile")}>
              <UserAvatar name={name} photoUrl={photoUrl} />
            </Link>
          </div>
        </div>

        <div className="mt-auto">
          <p className="text-[11px] font-bold uppercase tracking-wide text-white/75">
            {t("home.openUntil", {
              branch: branch.name,
              time: hhmmTo12Hour(branch.closeHour),
            })}
          </p>
          <h1 className="font-headline mt-1 inline-block -skew-x-3 text-[26px] leading-none uppercase text-white">
            <HeadingText heading={title} />
          </h1>
        </div>
      </div>
    </div>
  );
}
