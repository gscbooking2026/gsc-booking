import Image from "next/image";

/**
 * The Mini App's one loading treatment (docs/DESIGN.md: "no lingering
 * skeleton-loader states" — a spinner, not a skeleton) — the brand mark
 * inside a spinning gradient ring, centered while a screen waits on its
 * first fetch. Mirrors the admin dashboard's `BrandLoader`, sized for a
 * screen embedded in the Mini App's mobile shell rather than a full-page
 * splash.
 */
export function LoadingSpinner() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <BrandSpinner />
    </div>
  );
}

/** Just the mark in its spinning ring, for screens that lay it out
 *  themselves (e.g. aba-pay-page.tsx's "Confirming your payment…"). */
export function BrandSpinner() {
  return (
    <div className="relative flex h-12 w-12 items-center justify-center">
      <span className="brand-spinner-ring absolute inset-0 animate-spin rounded-full [mask:radial-gradient(farthest-side,transparent_calc(100%-3px),#000_calc(100%-3px))]" />
      <div className="relative h-8 w-8 overflow-hidden rounded-[9px] shadow-[0_6px_16px_rgba(0,0,0,0.15)]">
        <Image
          src="/brand/logo-mark.png"
          alt=""
          width={32}
          height={32}
          className="h-full w-full object-cover"
        />
      </div>
    </div>
  );
}
