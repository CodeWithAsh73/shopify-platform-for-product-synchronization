import { Queue } from 'bullmq';
import { createRedisConnection, QUEUE_NAMES } from '@relay/queue';
import { setTimeout as delay } from 'node:timers/promises';

// This checks the deployed consumer. It deliberately starts no local worker.
async function verifyWorker() {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error('Missing Redis configuration');
  const connection = createRedisConnection(url);
  connection.on('error', () => {});
  const queue = new Queue(QUEUE_NAMES.health, { connection });
  queue.on('error', () => {});
  try {
    const job = await queue.add('ping', {}, {
      attempts: 1, removeOnComplete: { age: 120, count: 50 }, removeOnFail: { count: 10 },
    });
    for (let i = 0; i < 30; i++) {
      await delay(500);
      const result = await queue.getJob(job.id);
      if (result?.returnvalue?.status === 'ok') {
        console.log('The deployed BullMQ worker completed the health job.');
        return;
      }
      if (result?.failedReason) break;
    }
    throw new Error('No successful health result');
  } finally {
    try { await queue.close(); } finally { connection.disconnect(); }
  }
}

const timeout = setTimeout(() => process.exit(1), 30000);
try {
  await verifyWorker();
} catch {
  console.error('Worker health check failed. Check Redis connectivity and worker status.');
  process.exitCode = 1;
} finally {
  clearTimeout(timeout);
}
