"use client";

import { useI18n } from "../_i18n/provider";
import { statusLabel } from "../_i18n/labels";

/** Tinted background + matching text, never a solid-fill badge (docs/DESIGN.md). */
const STYLES: Record<string, string> = {
  pending: "bg-pending-bg text-pending-text",
  unpaid: "bg-pending-bg text-pending-text",
  paid: "bg-positive-bg text-positive-text",
  completed: "bg-[#F1EFEA] text-[#6B685F]",
  cancelled: "bg-danger-bg text-danger-text",
  expired: "bg-[#F1EFEA] text-[#6B685F]",
  failed: "bg-danger-bg text-danger-text",
};

export function StatusPill({ status }: { status: string }) {
  const { lang } = useI18n();
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${
        STYLES[status] ?? "bg-[#F1EFEA] text-[#6B685F]"
      }`}
    >
      {statusLabel(lang, status)}
    </span>
  );
}
