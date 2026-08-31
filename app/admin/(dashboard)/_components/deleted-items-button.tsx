"use client";

import { Trash } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * The restore-a-deleted-record escape hatch every manage list carries. It sits
 * beside the record count rather than in the top-right action cluster: it is a
 * rare, secondary trip into an archive, so it shouldn't share weight with the
 * page's one primary CTA.
 */
export function DeletedItemsButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      onClick={onClick}
      size="sm"
      variant="ghost"
      className="text-[13px] text-[#6B685F] hover:text-[#16151F]"
    >
      <Trash className="h-3.5 w-3.5" />
      Deleted Items
    </Button>
  );
}
