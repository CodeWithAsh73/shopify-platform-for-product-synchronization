import { PrismaClient } from '@prisma/client';
export { Prisma, PrismaClient } from '@prisma/client';
export type { MemberRole } from '@prisma/client';
export function createDatabase() {
  return new PrismaClient({ log: [] });
}

