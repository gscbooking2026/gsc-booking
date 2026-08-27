import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";

/** Breadcrumb + back-to-Settings button shared by every settings management page. */
export function SettingsPageHeader({ title }: { title: string }) {
  return (
    <div className="mb-6">
      <div className="mb-2 flex items-center gap-1.5 text-[12px] text-[#8A8598]">
        <Link href="/admin/settings" className="hover:text-[#1E3FBF]">
          Settings
        </Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-[#16151F]">{title}</span>
      </div>
      <div className="flex items-center gap-3">
        <Link
          href="/admin/settings"
          aria-label="Back to Settings"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E4E1DA] bg-white hover:bg-[#F5F6F8]"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <h1 className="text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
          {title}
        </h1>
      </div>
    </div>
  );
}
