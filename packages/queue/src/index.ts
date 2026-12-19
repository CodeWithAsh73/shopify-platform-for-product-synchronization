import { Redis } from 'ioredis';
export const QUEUE_NAMES = { health: 'platform-health', drafts: 'catalog-draft-sync' } as const;
export function createRedisConnection(url: string) {
  return new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true });
}

