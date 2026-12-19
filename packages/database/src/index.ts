import { PrismaClient } from '@prisma/client';
export { Prisma, PrismaClient } from '@prisma/client';
export type { MemberRole } from '@prisma/client';
export function createDatabase() {
  // A burst of worker requests can occupy the small shared pool while editors save.
  // Bound time spent waiting separately from the execution deadline.
  return new PrismaClient({ log: [], transactionOptions: { maxWait: 12000, timeout: 15000 } });
}

