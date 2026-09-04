import type {
  AvailabilityResponse,
  AvailableCourt,
  CustomerBooking,
  CustomerProfile,
  NewsItem,
  VenueSummary,
} from "./types";

/**
 * Static fixtures for the mock-data UI pass (docs/screens/GSC Mini App -
 * Booking Flow.html, docs/DESIGN.md's Customer Design System). Every mini-app
 * screen reads from here instead of /api/customer/* for now, so the 7
 * screens render deterministically while the visuals get matched to the
 * reference — swap screens back to `customerFetcher`/`customerPost` once
 * this pass is done.
 */

export const MOCK_CUSTOMER: CustomerProfile = {
  customerId: "mock-customer",
  telegramId: null,
  name: "Sokha Chan",
  creditBalance: 48,
};

export const MOCK_VENUE: VenueSummary = {
  branch: {
    id: "mock-branch",
    name: "Grand Sport - Phnom Penh",
    address: null,
    openHour: "06:00",
    closeHour: "22:00",
  },
  sports: [
    { id: "badminton", name: "Badminton", courtCount: 6 },
    { id: "pickleball", name: "Pickleball", courtCount: 4 },
  ],
};

export const MOCK_NEWS: NewsItem[] = [
  {
    id: "news-1",
    title: "Bring 3 friends, play free",
    body: "Refer three friends who book their first session this month and your next hour is on us.",
    colorStyle: null,
  },
];

const COURT_TYPES = [
  { id: "badminton", name: "Badminton" },
  { id: "pickleball", name: "Pickleball" },
];

const BADMINTON_DESCRIPTORS: Record<string, string> = {
  "Court 1": "Nearest the entrance",
  "Court 2": "Centre · best lighting",
  "Court 3": "Standard",
  "Court 4": "Next to the lounge",
  "Court 5": "Standard",
  "Court 6": "Quiet end",
};

const PICKLEBALL_DESCRIPTORS: Record<string, string> = {
  "Court 1": "Nearest the entrance",
  "Court 2": "Standard",
  "Court 3": "Standard",
  "Court 4": "Quiet end",
};

/** Matches the reference's muted 6/10 AM and 4 PM cells — unavailable at
 *  every court, so those columns render disabled rather than filtered out. */
const UNAVAILABLE_HOURS = new Set(["06:00", "10:00", "16:00"]);

function buildHours(): AvailableCourt["hours"] {
  const hours: AvailableCourt["hours"] = [];
  for (let h = 6; h < 22; h++) {
    const hh = `${h.toString().padStart(2, "0")}:00`;
    const available = !UNAVAILABLE_HOURS.has(hh);
    for (const mark of [hh, `${h.toString().padStart(2, "0")}:30`]) {
      hours.push({
        hour: mark,
        durationMinutes: 30,
        fullCourtRate: "5.00", // $5/half-hour == $10/h, matching the reference's duration pricing
        perPersonRate: null,
        available,
      });
    }
  }
  return hours;
}

function buildCourts(
  courtType: { id: string; name: string },
  count: number,
  descriptors: Record<string, string>,
): AvailableCourt[] {
  return Array.from({ length: count }, (_, i) => {
    const code = `Court ${i + 1}`;
    return {
      id: `${courtType.id}-court-${i + 1}`,
      code,
      branch: { id: MOCK_VENUE.branch.id, name: MOCK_VENUE.branch.name },
      courtType,
      game: null,
      descriptor: descriptors[code],
      hours: buildHours(),
    };
  });
}

/** Same fixture for every date — this pass isn't modeling day-to-day
 *  availability, just giving every screen something to render. */
export function getMockAvailability(): AvailabilityResponse {
  return {
    date: "",
    courtTypes: COURT_TYPES,
    courts: [
      ...buildCourts(COURT_TYPES[0], 6, BADMINTON_DESCRIPTORS),
      ...buildCourts(COURT_TYPES[1], 4, PICKLEBALL_DESCRIPTORS),
    ],
  };
}

function atLocalTime(dayOffset: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

export const MOCK_BOOKINGS: CustomerBooking[] = [
  {
    id: "booking-1",
    no: "CS-000710",
    status: "confirmed",
    total: 10,
    peopleCount: 1,
    courtCode: "Court 2",
    courtType: "Badminton",
    branchName: MOCK_VENUE.branch.name,
    hours: ["19:00", "19:30"],
    startsAt: atLocalTime(0, 19),
    locked: false,
  },
  {
    id: "booking-2",
    no: "CS-000711",
    status: "pending",
    total: 20,
    peopleCount: 1,
    courtCode: "Court 1",
    courtType: "Pickleball",
    branchName: MOCK_VENUE.branch.name,
    hours: ["18:00", "18:30", "19:00", "19:30"],
    startsAt: atLocalTime(1, 18),
    locked: false,
  },
  {
    id: "booking-3",
    no: "CS-000712",
    status: "confirmed",
    total: 10,
    peopleCount: 1,
    courtCode: "Court 4",
    courtType: "Badminton",
    branchName: MOCK_VENUE.branch.name,
    hours: ["08:00", "08:30"],
    startsAt: atLocalTime(3, 8),
    // Fixed demo state (docs/DESIGN.md's lockout-window row), independent of
    // the real startsAt gap — this is static fixture data, not a live clock.
    locked: true,
  },
];
