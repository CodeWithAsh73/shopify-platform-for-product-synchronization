import { PrismaClient } from '@prisma/client';
export { Prisma, PrismaClient } from '@prisma/client';
export type { MemberRole } from '@prisma/client';
export function createDatabase(lane: 'api' | 'dispatch' = 'api') {
  // Isolate worker traffic so a delivery burst cannot exhaust the interactive pool.
  const url = lane === 'dispatch' && process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
  url?.searchParams.set('connection_limit', '1');
  return new PrismaClient({
    ...(url ? { datasourceUrl: url.toString() } : {}),
    log: [],
    transactionOptions: { maxWait: 12000, timeout: 15000 },
  });
}

