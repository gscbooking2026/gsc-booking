import { PrismaClient } from "@prisma/client";
import { WALKIN_CUSTOMER_UUID } from "../lib/walkin";
import { createClient } from "@supabase/supabase-js";
import * as dotenv from "dotenv";
import { filter, includes } from "lodash-es";

dotenv.config();

const prisma = new PrismaClient();

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  {
    auth: { autoRefreshToken: false, persistSession: false },
  },
);

const PERMISSIONS = [
  { code: "bookings.manage", name: "Manage Bookings", groupName: "Operations" },
  {
    code: "customers.manage",
    name: "Manage Customers",
    groupName: "Operations",
  },
  { code: "coupons.manage", name: "Manage Coupons", groupName: "Operations" },
  {
    code: "settings.manage",
    name: "Manage Settings (Branches, Court Types, Courts, Trainers, Sports, Credit Packages, News)",
    groupName: "Settings",
  },
  {
    code: "users.manage",
    name: "Manage Users, Roles & Permissions",
    groupName: "Settings",
  },
  { code: "reports.view", name: "View Reports", groupName: "Reports" },
];

const ADMIN_EMAIL = "admin@grandsports.local";
const ADMIN_PASSWORD = "changeme123";

async function main() {
  for (const p of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: p.code },
      update: { name: p.name, groupName: p.groupName },
      create: p,
    });
  }

  const adminRole = await prisma.role.upsert({
    where: { code: "admin" },
    update: {},
    create: {
      code: "admin",
      name: "Admin",
      description: "Full access to all admin functions",
      isSystem: true,
    },
  });

  const staffRole = await prisma.role.upsert({
    where: { code: "staff" },
    update: {},
    create: {
      code: "staff",
      name: "Staff",
      description: "Front-desk operations: bookings, customers, coupons",
      isSystem: true,
    },
  });

  const allPermissions = await prisma.permission.findMany();
  for (const perm of allPermissions) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: { roleId: adminRole.id, permissionId: perm.id },
      },
      update: {},
      create: { roleId: adminRole.id, permissionId: perm.id },
    });
  }

  const staffPermCodes = [
    "bookings.manage",
    "customers.manage",
    "coupons.manage",
  ];
  for (const perm of filter(allPermissions, (p) =>
    includes(staffPermCodes, p.code),
  )) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: { roleId: staffRole.id, permissionId: perm.id },
      },
      update: {},
      create: { roleId: staffRole.id, permissionId: perm.id },
    });
  }

  // Supabase Auth is the password store — create (or reuse) the auth identity,
  // then link it to our users row via supabase_uid.
  let supabaseUid: string;
  const existing = await prisma.user.findUnique({
    where: { email: ADMIN_EMAIL },
  });
  if (existing) {
    supabaseUid = existing.supabaseUid;
  } else {
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
      email_confirm: true,
    });
    if (error || !data.user) {
      throw new Error(
        `Failed to create Supabase Auth admin user: ${error?.message}`,
      );
    }
    supabaseUid = data.user.id;
  }

  await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    update: { supabaseUid, roleId: adminRole.id },
    create: {
      email: ADMIN_EMAIL,
      supabaseUid,
      name: "Admin",
      roleId: adminRole.id,
      isActive: true,
    },
  });

  // Seeded placeholder for walk-in bookings against an untracked individual.
  // credit_balance stays 0 by convention — never top up this row.
  const walkin = await prisma.customer.findFirst({
    where: { uuid: WALKIN_CUSTOMER_UUID },
  });
  if (!walkin) {
    await prisma.customer.create({
      data: {
        uuid: WALKIN_CUSTOMER_UUID,
        name: "General Customer",
        telegramId: null,
        status: "active",
        creditBalance: 0,
        isActive: true,
      },
    });
  }

  const PAYMENT_METHODS = [
    { name: "Cash", code: "cash", channel: "staff" },
    { name: "Card", code: "card", channel: "staff" },
    { name: "KHQR", code: "khqr", channel: "system" },
    { name: "Bank Transfer", code: "bank", channel: "system" },
    // The credit half of a split booking is allocated against this. Not a
    // gateway — it is the customer's own balance — but an allocation needs a
    // method to point at, and reports group by it.
    { name: "Credits", code: "credits", channel: "system" },
    // The paid amount a changed booking carries over to its replacement
    // (2026-10-16) — not new money, so reports must not count it as such.
    { name: "Carried from earlier booking", code: "carried", channel: "system" },
  ];
  for (const pm of PAYMENT_METHODS) {
    await prisma.paymentMethod.upsert({
      where: { code: pm.code },
      update: { name: pm.name, channel: pm.channel },
      create: { ...pm, isActive: true },
    });
  }

  console.log(
    `Seed complete. Admin login: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD} (change immediately).`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
