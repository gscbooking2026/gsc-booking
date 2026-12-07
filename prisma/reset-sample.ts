import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import * as dotenv from "dotenv";
import { map } from "lodash-es";

dotenv.config();

const prisma = new PrismaClient();
const supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

/** Removes everything prisma/seed-sample.ts creates, so it can be re-run cleanly. Never touches base seed data (roles, admin user, walk-in placeholder, payment methods). */
async function main() {
  const branches = await prisma.branch.findMany({ where: { name: { startsWith: "Grand Sports —" } } });
  const branchIds = map(branches, (b) => b.id);
  if (branchIds.length === 0) {
    console.log("No sample data found — nothing to reset.");
    return;
  }

  const courts = await prisma.court.findMany({ where: { branchId: { in: branchIds } } });
  const courtIds = map(courts, (c) => c.id);

  const bookings = await prisma.booking.findMany({ where: { branchId: { in: branchIds } } });
  const bookingIds = map(bookings, (b) => b.id);

  await prisma.creditHistoryLog.deleteMany({ where: { bookingId: { in: bookingIds } } });
  await prisma.paymentBooking.deleteMany({ where: { payment: { bookingId: { in: bookingIds } } } });
  await prisma.payment.deleteMany({ where: { bookingId: { in: bookingIds } } });
  await prisma.bookingSlot.deleteMany({ where: { bookingId: { in: bookingIds } } });
  await prisma.booking.deleteMany({ where: { id: { in: bookingIds } } });

  const sampleCustomerNames = ["Chan Sopheak", "Heng Sreymom", "Vong Sokha", "Kim Chenda", "Pich Sina", "Ros Dalin"];
  const sampleCustomers = await prisma.customer.findMany({ where: { name: { in: sampleCustomerNames } } });
  const sampleCustomerIds = map(sampleCustomers, (c) => c.id);
  await prisma.creditHistoryLog.deleteMany({ where: { customerId: { in: sampleCustomerIds } } });
  await prisma.customer.deleteMany({ where: { id: { in: sampleCustomerIds } } });

  const sampleCoupons = await prisma.coupon.findMany({ where: { redeemCode: { in: ["SUMMER25", "WELCOME10", "NEWYEAR5"] } } });
  await prisma.couponBranch.deleteMany({ where: { couponId: { in: map(sampleCoupons, (c) => c.id) } } });
  await prisma.coupon.deleteMany({ where: { id: { in: map(sampleCoupons, (c) => c.id) } } });

  await prisma.announcement.deleteMany({
    where: { titleEn: { in: ["Now Open — 12 Courts!", "Evening Peak Rates", "Holiday Hours (Draft)"] } },
  });
  await prisma.taxonomy.deleteMany({
    where: { name: { in: ["Goodwill credit", "Data correction", "Loyalty bonus"] }, type: "credit_adjustment" },
  });
  await prisma.creditPackage.deleteMany({ where: { name: { in: ["Starter", "Popular", "Value Pack"] } } });
  const sampleTrainers = await prisma.trainer.findMany({ where: { name: { in: ["Sok Dara", "Chan Sophea", "Ly Vannak"] } } });
  await prisma.trainerSport.deleteMany({ where: { trainerId: { in: map(sampleTrainers, (t) => t.id) } } });
  await prisma.trainer.deleteMany({ where: { id: { in: map(sampleTrainers, (t) => t.id) } } });

  await prisma.courtSlotBlock.deleteMany({ where: { courtId: { in: courtIds } } });
  await prisma.courtSport.deleteMany({ where: { courtId: { in: courtIds } } });
  await prisma.court.deleteMany({ where: { id: { in: courtIds } } });

  const sampleCourtTypes = await prisma.courtType.findMany({ where: { name: { in: ["Medium Court", "Large Court"] } } });
  const sampleCourtTypeIds = map(sampleCourtTypes, (ct) => ct.id);
  await prisma.courtSlot.deleteMany({ where: { courtTypeId: { in: sampleCourtTypeIds } } });
  await prisma.courtType.deleteMany({ where: { id: { in: sampleCourtTypeIds } } });
  await prisma.sport.deleteMany({ where: { code: { in: ["badminton", "pickleball"] } } });

  await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });

  const staffUser = await prisma.user.findUnique({ where: { email: "frontdesk@grandsports.local" } });
  if (staffUser) {
    await prisma.user.delete({ where: { id: staffUser.id } });
    await supabaseAdmin.auth.admin.deleteUser(staffUser.supabaseUid);
  }

  console.log("Sample data removed. Run `pnpm run db:seed:sample` to reseed.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
