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
  game: { id: string; name: string } | null;
  hours: AvailableHour[];
};

export type AvailabilityResponse = {
  date: string;
  courts: AvailableCourt[];
  courtTypes: { id: string; name: string }[];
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
};
