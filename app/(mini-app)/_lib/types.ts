/** The shapes /api/customer/* returns — the projections in those handlers, not
 *  the Prisma models. Kept here because only the Mini App consumes them. */

export type CustomerProfile = {
  customerId: string;
  telegramId: string | null;
  name: string;
  creditBalance: number;
};

export type NewsItem = {
  id: string;
  title: string;
  body: string | null;
  colorStyle: string | null;
};

export type AvailableHour = {
  hour: string; // "HH:MM" — the cell's own start mark, half-hour or hour
  durationMinutes: 30 | 60;
  fullCourtRate: string | null;
  perPersonRate: string | null;
  available: boolean;
};

export type AvailableCourt = {
  id: string;
  code: string;
  branch: { id: string; name: string };
  courtType: { id: string; name: string };
  sport: { id: string; name: string } | null;
  /** One-line location note ("Nearest the entrance") shown under the court
   *  name in Duration & Courts — not modeled server-side yet. */
  descriptor?: string;
  hours: AvailableHour[];
};

export type AvailabilityResponse = {
  date: string;
  courts: AvailableCourt[];
  courtTypes: { id: string; name: string }[];
};

export type VenueSummary = {
  branch: {
    id: string;
    name: string;
    address: string | null;
    openHour: string; // "HH:MM"
    closeHour: string; // "HH:MM"
  };
  sports: { id: string; name: string; courtCount: number }[];
};

export type CustomerBranch = {
  id: string;
  name: string;
  address: string | null;
  openHour: string; // "HH:MM"
  closeHour: string; // "HH:MM"
  courtCount: number;
};

export type CustomerBooking = {
  id: string;
  no: string;
  status: string;
  total: number;
  peopleCount: number;
  courtCode: string;
  courtType: string;
  branchName: string;
  hours: string[];
  startsAt: string | null;
  /** Within the cancellation window (docs/DESIGN.md's "modify/cancel locked" state). */
  locked: boolean;
  courtId: string;
  branchId: string;
  courtTypeId: string;
  /** The session's venue date, "YYYY-MM-DD" — null for a slotless booking. */
  date: string | null;
  /** Customer changes used (max 2) — shown as "Modify (n/2)". */
  modificationCount: number;
  canModify: boolean;
  /** Why the booking can't be changed now; null when it can. */
  modifyReason: string | null;
  /** The court's sport — the ticket's tag; null if its sport was unlinked. */
  sport: string | null;
  /** Price before the promo; `total` is after it. */
  subTotal: number;
  discount: number;
  promoCode: string | null;
  /** Payment method codes that paid ("credits", "khqr", "cash"), in order. */
  paidWith: string[];
  /** Net credit this booking cost the customer; `total` minus this is what
   *  the bank took. */
  creditApplied: number;
};
