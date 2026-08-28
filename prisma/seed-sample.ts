import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import * as dotenv from "dotenv";
import { map, times } from "lodash-es";
import { createWalkInBooking, cancelBooking } from "../lib/core/bookings";
import { adjustCustomerCredit } from "../lib/core/customers";

dotenv.config();

const prisma = new PrismaClient();

const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const MARKER_BRANCH_NAME = "Grand Sports — Phnom Penh";

const BADMINTON_COURT_COUNT = 8;
const PICKLEBALL_COURT_COUNT = 4;

function daysFromNow(n: number) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function main() {
  const existing = await prisma.branch.findFirst({ where: { name: MARKER_BRANCH_NAME } });
  if (existing) {
    console.log("Sample data already present (found branch 'Grand Sports — Phnom Penh') — skipping.");
    console.log("To reseed from scratch, clear the tables and re-run `pnpm run db:seed:sample`.");
    return;
  }

  const adminUser = await prisma.user.findUniqueOrThrow({ where: { email: "admin@grandsports.local" } });
  const staffRole = await prisma.role.findUniqueOrThrow({ where: { code: "staff" } });

  // ── Branch ────────────────────────────────────────────────────────────
  // A single venue. Doors open 06:00 and close 23:00, which is what the
  // hourly court slots below mirror: 06:00 through 22:00 are bookable.
  const branchPP = await prisma.branch.create({
    data: { name: MARKER_BRANCH_NAME, address: "St 271, Phnom Penh", openHour: hm("06:00"), closeHour: hm("23:00"), isActive: true },
  });
  console.log("✓ Branch");

  // ── Court Types & Games ──────────────────────────────────────────────
  // Court types are size categories, independent of the sport(s) a given
  // court supports (that's Games/CourtGame, below). The venue runs two
  // sizes: Medium for the badminton halls, Large for the pickleball courts.
  // Rates aren't set here — they live on each court type's hourly slots, seeded below.
  const [ctMedium, ctLarge] = await Promise.all([
    prisma.courtType.create({
      data: { name: "Medium Court", internalNote: "Mid-size indoor court — the badminton halls", isActive: true },
    }),
    prisma.courtType.create({
      data: { name: "Large Court", internalNote: "Full-size indoor court — the pickleball courts", isActive: true },
    }),
  ]);
  const [gameBadminton, gamePickleball] = await Promise.all([
    prisma.game.create({ data: { name: "Badminton", code: "badminton", isActive: true } }),
    prisma.game.create({ data: { name: "Pickleball", code: "pickleball", isActive: true } }),
  ]);
  console.log("✓ Court Types & Games");

  // ── Courts ────────────────────────────────────────────────────────────
  // 8 badminton + 4 pickleball, all active. The code doubles as the label
  // shown on the Live Courts board, so it reads as a court name.
  async function createCourt(code: string, courtTypeId: bigint, gameId: bigint, maxPeople: number) {
    return prisma.court.create({
      data: {
        branchId: branchPP.id,
        courtTypeId,
        code,
        maxPeople,
        status: "active",
        isActive: true,
        games: { create: [{ gameId, isActive: true }] },
      },
    });
  }

  const badmintonCourts = [];
  for (const n of times(BADMINTON_COURT_COUNT, (i) => i + 1)) {
    badmintonCourts.push(await createCourt(`Badminton Court ${n}`, ctMedium.id, gameBadminton.id, 4));
  }
  const pickleballCourts = [];
  for (const n of times(PICKLEBALL_COURT_COUNT, (i) => i + 1)) {
    pickleballCourts.push(await createCourt(`Pickleball Court ${n}`, ctLarge.id, gamePickleball.id, 4));
  }
  console.log(`✓ Courts (${badmintonCourts.length} badminton, ${pickleballCourts.length} pickleball)`);

  // ── Court Slots (24 hourly rows per court type — every court of that type
  // shares the same open/closed hours, and each open hour carries its own price,
  // so evening peak hours can cost more than the morning) ──────────────────
  // Open 06:00–22:00 inclusive (17 bookable hours), matching the branch hours.
  const OPEN_HOURS = times(17, (i) => `${(i + 6).toString().padStart(2, "0")}:00`);
  const PEAK_HOURS = ["17:00", "18:00", "19:00", "20:00", "21:00"];

  type SlotRates = {
    weekdayFullCourtRate?: number;
    weekdayPerPersonRate?: number;
    weekendFullCourtRate?: number;
    weekendPerPersonRate?: number;
    holidayFullCourtRate?: number;
    holidayPerPersonRate?: number;
  };

  async function seedCourtTypeSlots(courtTypeId: bigint, offPeak: SlotRates, peak: SlotRates) {
    for (let h = 0; h < 24; h++) {
      const hour = `${h.toString().padStart(2, "0")}:00`;
      const isOpen = OPEN_HOURS.includes(hour);
      await prisma.courtSlot.create({
        data: {
          courtTypeId,
          hour: hm(hour),
          status: isOpen ? "open" : "closed",
          isActive: true,
          // A closed hour carries no pricing.
          ...(isOpen ? (PEAK_HOURS.includes(hour) ? peak : offPeak) : {}),
        },
      });
    }
  }

  // Medium (badminton) carries dual pricing — one hour offers both a full-court
  // rate and a per-person rate, and staff pick the mode per booking.
  await seedCourtTypeSlots(
    ctMedium.id,
    { weekdayFullCourtRate: 12, weekdayPerPersonRate: 4, weekendFullCourtRate: 15, weekendPerPersonRate: 5, holidayFullCourtRate: 18, holidayPerPersonRate: 6 },
    { weekdayFullCourtRate: 18, weekdayPerPersonRate: 5, weekendFullCourtRate: 22, weekendPerPersonRate: 6, holidayFullCourtRate: 25, holidayPerPersonRate: 7 },
  );
  // Large (pickleball) is full-court only. Holiday is left blank off-peak, so
  // those bookings fall back to the weekday rate.
  await seedCourtTypeSlots(
    ctLarge.id,
    { weekdayFullCourtRate: 20, weekendFullCourtRate: 24 },
    { weekdayFullCourtRate: 28, weekendFullCourtRate: 32, holidayFullCourtRate: 36 },
  );
  console.log("✓ Court Slots");

  // ── Trainers ──────────────────────────────────────────────────────────
  await Promise.all([
    prisma.trainer.create({
      data: { name: "Sok Dara", contact: "012 345 678", branchId: branchPP.id, hourlyRate: 15, status: "available", isActive: true,
        games: { create: [{ gameId: gameBadminton.id, isActive: true }, { gameId: gamePickleball.id, isActive: true }] } },
    }),
    prisma.trainer.create({
      data: { name: "Chan Sophea", contact: "012 456 789", branchId: branchPP.id, hourlyRate: 12, status: "available", isActive: true,
        games: { create: [{ gameId: gameBadminton.id, isActive: true }] } },
    }),
    prisma.trainer.create({
      data: { name: "Ly Vannak", contact: "012 567 890", branchId: null, hourlyRate: 18, status: "on_leave", isActive: true,
        games: { create: [{ gameId: gamePickleball.id, isActive: true }] } },
    }),
  ]);
  console.log("✓ Trainers");

  // ── Credit Packages ───────────────────────────────────────────────────
  await prisma.creditPackage.createMany({
    data: [
      { name: "Starter", credits: 15, price: 14, badge: null, isActive: true },
      { name: "Popular", credits: 30, price: 27, badge: "Most Popular", isActive: true },
      { name: "Value Pack", credits: 60, price: 50, badge: "Best Value", isActive: true },
    ],
  });
  console.log("✓ Credit Packages");

  // ── Credit Adjustment Types (taxonomies) ─────────────────────────────
  const [adjGoodwill, adjCorrection, adjLoyalty] = await Promise.all([
    prisma.taxonomy.create({ data: { name: "Goodwill credit", type: "credit_adjustment", isActive: true } }),
    prisma.taxonomy.create({ data: { name: "Data correction", type: "credit_adjustment", isActive: true } }),
    prisma.taxonomy.create({ data: { name: "Loyalty bonus", type: "credit_adjustment", isActive: true } }),
  ]);
  console.log("✓ Credit Adjustment Types");

  // ── Coupons ───────────────────────────────────────────────────────────
  await prisma.coupon.create({
    data: {
      redeemCode: "SUMMER25", name: "Summer Splash", description: "25% off any booking.",
      discountType: "percent", discountValue: 25, status: "live", isActive: true,
      validFrom: new Date(daysFromNow(-5)), validTo: new Date(daysFromNow(30)),
      branches: { create: [{ branchId: branchPP.id, isActive: true }] },
    },
  });
  await prisma.coupon.create({
    data: {
      redeemCode: "WELCOME10", name: "Welcome Bonus", description: "$10 off a customer's first booking.",
      discountType: "fixed", discountValue: 10, usePerUser: 1, status: "live", isActive: true,
      validFrom: new Date(daysFromNow(-30)), validTo: new Date(daysFromNow(60)),
      branches: { create: [{ branchId: branchPP.id, isActive: true }] },
    },
  });
  await prisma.coupon.create({
    data: {
      redeemCode: "NEWYEAR5", name: "New Year Special", description: "Expired promo, kept for the Coupons list.",
      discountType: "percent", discountValue: 5, status: "paused", isActive: true,
      validFrom: new Date(daysFromNow(-60)), validTo: new Date(daysFromNow(-30)),
      branches: { create: [{ branchId: branchPP.id, isActive: true }] },
    },
  });
  console.log("✓ Coupons");

  // ── News Banners ──────────────────────────────────────────────────────
  await prisma.newsBanner.createMany({
    data: [
      { title: "Now Open — 12 Courts!", body: "8 badminton and 4 pickleball courts, open daily 06:00–23:00.", branchId: null, colorStyle: "green", isLive: true, isActive: true },
      { title: "Evening Peak Rates", body: "Courts booked 17:00–21:00 are charged at the peak rate.", branchId: branchPP.id, colorStyle: "amber", isLive: true, isActive: true },
      { title: "Holiday Hours (Draft)", body: "Not published yet — Khmer New Year hours TBD.", branchId: null, colorStyle: "dark", isLive: false, isActive: true },
    ],
  });
  console.log("✓ News Banners");

  // ── Customers (with a mix of starting credit) ────────────────────────
  const customerNames: [string, string | null][] = [
    ["Chan Sopheak", "@chansopheak"],
    ["Heng Sreymom", "@srey_mom"],
    ["Vong Sokha", null],
    ["Kim Chenda", "@kimchenda"],
    ["Pich Sina", null],
    ["Ros Dalin", "@rosdalin88"],
  ];
  const customers = await Promise.all(
    map(customerNames, ([name, telegramId]) =>
      prisma.customer.create({ data: { name, telegramId, status: "active", creditBalance: 0, isActive: true } }),
    ),
  );
  // Grant a couple of customers starting credit via a real ledger entry (loyalty bonus / goodwill).
  await adjustCustomerCredit(customers[0].id, { adjustmentTypeId: adjLoyalty.id.toString(), amount: 50 });
  await adjustCustomerCredit(customers[1].id, { adjustmentTypeId: adjGoodwill.id.toString(), amount: 20 });
  await adjustCustomerCredit(customers[3].id, { adjustmentTypeId: adjCorrection.id.toString(), amount: 15 });
  console.log("✓ Customers + starting credit");

  // ── Bookings (created through the real booking/cancel logic) ────────
  const walkin = await prisma.customer.findFirstOrThrow({ where: { uuid: "00000000-0000-0000-0000-000000000001" } });

  const b1 = await createWalkInBooking(
    {
      courtId: badmintonCourts[0].id.toString(), date: daysFromNow(1), hours: ["08:00"],
      pricingMode: "full_court",
      customerId: customers[0].id.toString(),
      peopleCount: 1,
    },
    adminUser.id,
  );

  // Demonstrates the dual-pricing capability: the badminton courts also support per-person booking.
  await createWalkInBooking(
    {
      courtId: badmintonCourts[3].id.toString(), date: daysFromNow(2), hours: ["18:00", "19:00"],
      pricingMode: "per_person",
      customerId: customers[3].id.toString(),
      peopleCount: 2,
    },
    adminUser.id,
  );

  await createWalkInBooking(
    {
      courtId: pickleballCourts[0].id.toString(), date: daysFromNow(0), hours: ["09:00"],
      pricingMode: "full_court",
      customerId: customers[2].id.toString(),
      peopleCount: 1,
    },
    adminUser.id,
  );

  await createWalkInBooking(
    {
      courtId: pickleballCourts[2].id.toString(), date: daysFromNow(0), hours: ["20:00"],
      pricingMode: "full_court",
      customerId: walkin.id.toString(), peopleCount: 1,
    },
    adminUser.id,
  );

  // A cancelled booking, exercised through the real cancel path.
  const toCancel = await createWalkInBooking(
    {
      courtId: badmintonCourts[6].id.toString(), date: daysFromNow(3), hours: ["18:00"],
      pricingMode: "full_court",
      customerId: customers[5].id.toString(),
      peopleCount: 1,
    },
    adminUser.id,
  );
  await cancelBooking(toCancel.id, adminUser.id);

  // Two past bookings marked completed directly — no "session ended" flow exists yet to do this via the API.
  const past1 = await createWalkInBooking(
    {
      courtId: badmintonCourts[1].id.toString(), date: daysFromNow(-2), hours: ["09:00"],
      pricingMode: "full_court",
      customerId: customers[0].id.toString(),
      peopleCount: 1,
    },
    adminUser.id,
  );
  const past2 = await createWalkInBooking(
    {
      courtId: pickleballCourts[1].id.toString(), date: daysFromNow(-1), hours: ["19:00"],
      pricingMode: "full_court",
      customerId: customers[1].id.toString(),
      peopleCount: 2,
    },
    adminUser.id,
  );
  await prisma.booking.updateMany({ where: { id: { in: [past1.id, past2.id] } }, data: { status: "completed" } });

  console.log(`✓ Bookings (${[b1.id, past1.id, past2.id].length + 4} created, 1 cancelled) — walk-in placeholder: ${walkin.name}`);

  // ── Extra staff user for testing role-scoped permissions ────────────
  const STAFF_EMAIL = "frontdesk@grandsports.local";
  const STAFF_PASSWORD = "frontdesk123";
  const { data: staffAuth, error: staffAuthError } = await supabaseAdmin.auth.admin.createUser({
    email: STAFF_EMAIL, password: STAFF_PASSWORD, email_confirm: true,
  });
  if (staffAuthError || !staffAuth.user) {
    throw new Error(`Failed to create staff auth account: ${staffAuthError?.message}`);
  }
  await prisma.user.create({
    data: { email: STAFF_EMAIL, supabaseUid: staffAuth.user.id, name: "Front Desk", roleId: staffRole.id, isActive: true },
  });
  console.log(`✓ Staff user: ${STAFF_EMAIL} / ${STAFF_PASSWORD}`);

  console.log("\nSample data seeded. Log in as:");
  console.log("  Admin — admin@grandsports.local / changeme123");
  console.log(`  Staff — ${STAFF_EMAIL} / ${STAFF_PASSWORD}`);
}

function hm(hhmm: string) {
  return new Date(`1970-01-01T${hhmm}:00.000Z`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
