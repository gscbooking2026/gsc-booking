"use client";

import { useCallback, useState } from "react";
import Image from "next/image";
import { Play } from "lucide-react";
import { localized } from "@/lib/announcements";
import { useI18n } from "../_i18n/provider";
import { haptic } from "../_lib/telegram";
import type { CustomerAnnouncement } from "../_lib/types";
import { AnnouncementSheet } from "./announcement-sheet";

/**
 * Home's "Announcements" row (2026-11-27), under "Your Upcoming": one card per
 * announcement staff have showing (Settings › Announcements), scrolling
 * sideways. The title sits on the photo, like the branch cards. Tapping a card
 * opens it in full. Renders nothing when there are none.
 */
export function AnnouncementsSection({
  announcements,
}: {
  announcements: CustomerAnnouncement[];
}) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState<CustomerAnnouncement | null>(null);
  const close = useCallback(() => setOpen(null), []);

  if (announcements.length === 0) return null;

  // One card has nothing to scroll to, so it takes the full width.
  const single = announcements.length === 1;
  const cardWidth = single ? "w-full" : "w-[260px]";

  return (
    <section className="mt-6">
      <h2 className="px-5 text-[11px] font-bold uppercase tracking-wide text-[#6B685F]">
        {t("home.announcements")}
      </h2>
      {/* Bleeds to the screen edges so the next card peeks in. */}
      <div className="mt-3 flex snap-x snap-mandatory scroll-px-5 gap-3 overflow-x-auto px-5 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {announcements.map((announcement) => (
          <button
            key={announcement.id}
            type="button"
            onClick={() => {
              haptic();
              setOpen(announcement);
            }}
            className={`card-shadow relative block aspect-video ${cardWidth} shrink-0 snap-start overflow-hidden rounded-2xl border border-[#E1DDD3] bg-[#F1EFEA] text-left`}
          >
            <Image
              src={announcement.bannerUrl}
              alt=""
              fill
              sizes={single ? "100vw" : "260px"}
              className="object-cover"
            />
            <div className="absolute inset-0 bg-linear-to-t from-black/75 via-black/10 to-transparent" />
            {/* The card stays a photo; this says opening it plays a video. */}
            {announcement.videoUrl ? (
              <span className="absolute top-2.5 right-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/55">
                <Play className="h-3.5 w-3.5 fill-white text-white" />
              </span>
            ) : null}
            {/* The padding sits on the wrapper: on the clamped text itself, the
                cut-off third line shows through the bottom padding. */}
            <div className="absolute inset-x-0 bottom-0 p-3">
              <p className="line-clamp-2 text-[14px] font-bold leading-tight text-white wrap-anywhere">
                {localized(announcement.title, lang) ?? announcement.title.en}
              </p>
            </div>
          </button>
        ))}
      </div>

      {open ? <AnnouncementSheet announcement={open} onClose={close} /> : null}
    </section>
  );
}
