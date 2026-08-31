import { PrismaClient } from "@prisma/client";

// Every id/fk in this schema is a Postgres BIGINT, which Prisma returns as a
// JS bigint — JSON.stringify throws on those by default. Route handlers rely
// on plain NextResponse.json(...) everywhere, so serialize bigints as
// strings globally rather than special-casing every response.
declare global {
  interface BigInt {
    toJSON(): string;
  }
}
BigInt.prototype.toJSON = function () {
  return this.toString();
};

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
