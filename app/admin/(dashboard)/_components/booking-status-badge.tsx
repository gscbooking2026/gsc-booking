import { Badge } from "@/components/ui/badge";
import { formatEnum } from "@/lib/format";

/** One definition of what each booking status looks like, shared by every
 *  surface that shows one — the detail dialog and the edit drawer. Kept here
 *  rather than private to either, so a status can't read green on one screen
 *  and grey on the other. Also a booking change's status in the Modify
 *  history (2026-10-20): `refunded` / `modified` went through, like `paid`.
 *
 *  Grouped by what the status MEANS, not by name: the two that mean the
 *  booking is good (`paid`, `completed`) share a colour, and the three
 *  that mean it is over (`cancelled`, `expired`, `failed`) share another. */
const STATUS_STYLES: Record<string, string> = {
  paid: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  completed: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  refunded: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  modified: "bg-[#E4F0E8] text-[#2E6B4F] hover:bg-[#E4F0E8]",
  pending: "bg-[#FCEFD8] text-[#B5731B] hover:bg-[#FCEFD8]",
  unpaid: "bg-[#FCEFD8] text-[#B5731B] hover:bg-[#FCEFD8]",
  cancelled: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
  expired: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
  failed: "bg-[#F6E2DF] text-[#C0392B] hover:bg-[#F6E2DF]",
};

export function BookingStatusBadge({ status }: { status: string }) {
  // An unknown status still renders, in the Badge's own neutral styling — a
  // status added to the schema before this map should read as itself, not
  // vanish from a screen staff are using to decide something.
  return <Badge className={STATUS_STYLES[status] ?? ""}>{formatEnum(status)}</Badge>;
}
