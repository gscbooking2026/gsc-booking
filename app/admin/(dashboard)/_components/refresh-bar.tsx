"use client";

import { cn } from "@/lib/utils";

/**
 * A hairline progress bar pinned to the top of the viewport while a background
 * refetch is in flight. Polling pages update under the staff member's hands, so
 * something has to say "this is being refreshed" — but the whole point of a poll
 * is that it doesn't interrupt, which rules out the full-screen BrandLoader.
 *
 * The bar stays mounted and fades out instead of unmounting: a 30s poll that
 * resolves in 200ms would otherwise flash a bar in and out, which reads as a
 * glitch rather than as progress.
 */
export function RefreshBar({ active, className }: { active: boolean; className?: string }) {
  return (
    <div
      aria-hidden={!active}
      className={cn(
        "pointer-events-none fixed inset-x-0 top-0 z-[60] h-[3px] overflow-hidden transition-opacity duration-300",
        active ? "opacity-100" : "opacity-0",
        className,
      )}
    >
      <div
        className={cn("brand-gradient-bg h-full w-[25%] rounded-full", active && "animate-progress-slide")}
      />
    </div>
  );
}
