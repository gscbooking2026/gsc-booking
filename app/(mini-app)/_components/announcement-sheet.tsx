"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import { X } from "lucide-react";
import { localized } from "@/lib/announcements";
import { useI18n } from "../_i18n/provider";
import { openExternal } from "../_lib/telegram";
import type { CustomerAnnouncement } from "../_lib/types";

/**
 * One announcement in full (2026-11-27): banner, title and the description
 * staff wrote in Settings › Announcements. Opened by tapping a Home card.
 *
 * Full screen (user ask, 2026-11-27) — it covers Home, bottom nav included,
 * so a long description has the whole height to read in. It slides up from
 * the bottom as it opens, like the Top up thank-you. Ways out: ✕ and Escape.
 * No swipe-to-close: Telegram's own downward swipe collapses the whole Mini
 * App.
 *
 * The description is HTML shown as is. That is safe because the server cleans
 * it on every save (lib/rich-text.ts) — nothing else writes that column.
 */
export function AnnouncementSheet({
  announcement,
  onClose,
}: {
  announcement: CustomerAnnouncement;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);

  // Focus goes into the sheet while it's up and back to the card after.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => previouslyFocused?.focus?.();
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  // A link in the description: Telegram's WebView drops plain navigations, so
  // hand it to Telegram to open outside (see openExternal).
  function handleDescriptionClick(e: React.MouseEvent<HTMLDivElement>) {
    const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
    if (!href) return;
    e.preventDefault();
    openExternal(href);
  }

  const title = localized(announcement.title, lang) ?? announcement.title.en;
  const description = localized(announcement.description, lang);

  return (
    // The dimmed sides only show in a window wider than the Mini App's column.
    <div
      className="fixed inset-0 z-50 flex justify-center bg-black/40 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="announcement-sheet-title"
        className="relative flex h-full w-full max-w-[500px] flex-col bg-white outline-none animate-in slide-in-from-bottom duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Floats over the photo and stays put while the content scrolls. */}
        <button
          onClick={onClose}
          aria-label={t("common.close")}
          className="card-shadow absolute top-[calc(0.75rem+env(safe-area-inset-top))] right-5 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-[#E1DDD3] bg-white"
        >
          <X className="h-4 w-4 text-[#16151F]" />
        </button>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          {/* Edge to edge (user ask, 2026-11-27): no margin, radius or border.
              With a video, it plays here in place of the photo — started
              muted, because phones only let a video start by itself that way;
              the player's own controls turn the sound on. The photo shows
              until the video has loaded. A tall video keeps its shape, with
              black at the sides. */}
          <div className="relative aspect-video w-full bg-[#F1EFEA]">
            {announcement.videoUrl ? (
              <video
                src={announcement.videoUrl}
                poster={announcement.bannerUrl}
                autoPlay
                muted
                playsInline
                controls
                preload="metadata"
                className="absolute inset-0 h-full w-full bg-black object-contain"
              />
            ) : (
              <Image
                src={announcement.bannerUrl}
                alt=""
                fill
                sizes="100vw"
                className="object-cover"
              />
            )}
          </div>
          <h2
            id="announcement-sheet-title"
            className="mt-4 px-5 text-[18px] font-bold leading-snug text-[#16151F] wrap-anywhere"
          >
            {title}
          </h2>
          {description ? (
            <div
              className="rich-text mt-3 px-5 text-[14px] text-[#3A382F]"
              onClick={handleDescriptionClick}
              dangerouslySetInnerHTML={{ __html: description }}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
