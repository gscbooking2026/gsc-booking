import Image from "next/image";
import { cn } from "@/lib/utils";

/**
 * The dashboard's one loading indicator: the brand mark inside a spinning gradient
 * ring. Used by the route-level `loading.tsx` and by any client page waiting on a
 * fetch, so "something is loading" always looks the same wherever it happens.
 */
export function BrandLoader({
  label,
  size = "default",
  className,
}: {
  /** Omitted on in-page loads, where the surrounding UI already says what's coming. */
  label?: string;
  /** `sm` is for loading inside a page; `default` is the full-screen route splash. */
  size?: "sm" | "default";
  className?: string;
}) {
  const ring = size === "sm" ? "h-11 w-11" : "h-16 w-16";
  const mark = size === "sm" ? 30 : 44;

  return (
    <div className={cn("flex flex-col items-center justify-center gap-4", className)}>
      <div className={cn("relative flex items-center justify-center", ring)}>
        <span className="brand-gradient-bg absolute inset-0 animate-spin rounded-full [mask:radial-gradient(farthest-side,transparent_calc(100%-3px),#000_calc(100%-3px))]" />
        <div
          className="relative overflow-hidden rounded-[11px] shadow-[0_8px_20px_rgba(0,0,0,0.15)]"
          style={{ height: mark, width: mark }}
        >
          <Image src="/brand/logo-mark.png" alt="" width={44} height={44} className="h-full w-full object-cover" />
        </div>
      </div>
      {label ? (
        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#8A8598]">{label}</p>
      ) : null}
    </div>
  );
}
