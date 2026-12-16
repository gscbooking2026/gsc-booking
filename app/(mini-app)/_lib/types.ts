/** The shapes /api/customer/* returns — the projections in those handlers, not
 *  the Prisma models. Kept here because only the Mini App consumes them. */

import type { Localized } from "@/lib/announcements";

export type CustomerProfile = {
  customerId: string;
  telegramId: string | null;
  name: string;
  creditBalance: number;
};

/** One Home announcement card (Settings › Announcements), in display order.
 *  Both languages arrive; Khmer falls back to English where it's blank
 *  (`localized`). `description` is HTML the server cleaned on save. */
export type CustomerAnnouncement = {
  id: string;
  bannerUrl: string;
  /** An MP4 that plays in place of the banner once the card is opened. */
  videoUrl: string | null;
  title: { en: string; km: string | null };
  description: Localized;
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
  bannerUrl: string | null;
};

/** One Home hero photo (Settings › Banners), in display order. */
export type CustomerHomeBanner = { id: string; url: string };

export type CustomerBooking = {
  id: string;
  /** null until it is paid for. */
  no: string | null;
  status: string;
  total: number;
  peopleCount: number;
  courtCode: string;
  courtType: string;
  branchName: string;
  hours: string[];
  startsAt: string | null;
  /** Within the cancellation window (docs/DESIGN.md's "cancel locked" state). */
  locked: boolean;
  courtId: string;
  branchId: string;
  courtTypeId: string;
  /** The session's venue date, "YYYY-MM-DD" — null for a slotless booking. */
  date: string | null;
  /** The court's sport — the ticket's tag; null if its sport was unlinked. */
  sport: string | null;
  /** Price before the promo — court + add-ons; `total` is after it. */
  subTotal: number;
  /** Add-on lines as booked (2026-11-18); empty when none. */
  addOns: BookingAddOnLine[];
  discount: number;
  promoCode: string | null;
  /** The coupon's name — what the ticket's Promo row shows (2026-12-15). */
  promoName: string | null;
  /** The note the customer typed when booking (2026-11-20); null if none. */
  customerNote: string | null;
  /** Payment method codes that paid ("credits", "khqr", "cash"), in order. */
  paidWith: string[];
  /** Net credit this booking cost the customer; `total` minus this is what
   *  the bank took. */
  creditApplied: number;
  /** Modify (2026-11-12): changes made so far, changes still allowed, why it
   *  can't be changed right now (null = it can), and the row it replaced. */
  modifiedCount: number;
  changesLeft: number;
  modifyBlock: ModifyBlock | null;
  referenceBookingId: string | null;
};

/** An add-on the branch offers (GET /api/customer/add-ons, 2026-11-18). */
export type CustomerAddOn = {
  id: string;
  name: string;
  price: number;
  /** "hour" = price × qty × the booking's hours (2026-11-18). */
  priceUnit: "booking" | "hour";
  /** Optional photo (2026-11-21); null when the add-on has none. */
  imageUrl: string | null;
  /** Modify: the most that can be picked — the booked quantity of an add-on
   *  the branch no longer offers. Unset = MAX_ADD_ON_QUANTITY. */
  maxQuantity?: number;
};

/** One add-on line on a booking, as the ticket shows it. */
export type BookingAddOnLine = {
  /** On a booking's own lines (GET /api/customer/bookings), for Modify. */
  addOnId?: string;
  /** Unit price as booked — same. */
  price?: number;
  priceUnit?: "booking" | "hour";
  name: string;
  quantity: number;
  amount: number;
  /** Booking hours charged; null (or absent) for a per-booking add-on. */
  hours?: number | null;
};

/** Mirrors `ModifyBlock` in lib/core/booking-modify.ts (kept here so the
 *  Mini App never imports that server module). */
export type ModifyBlock =
  | "not_paid"
  | "not_mini_app"
  | "limit_reached"
  | "too_late"
  | "change_in_progress";
