/** The seeded placeholder customer that walk-in bookings attach to when the guest
 * isn't worth a record of their own (see prisma/seed.ts). Its uuid is fixed so
 * both the seed and the UI can find the row without matching on its name. */
export const WALKIN_CUSTOMER_UUID = "00000000-0000-0000-0000-000000000001";
