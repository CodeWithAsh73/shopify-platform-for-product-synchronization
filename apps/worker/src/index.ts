import { loadWorkspaceEnv, readServerConfig } from '@relay/config';
import { createRedisConnection, QUEUE_NAMES } from '@relay/queue';
import { Worker } from 'bullmq';
import pino from 'pino';
import { startSync } from './sync.js';

loadWorkspaceEnv();
const config = readServerConfig();
const logger = pino({ level: config.LOG_LEVEL });
if (!config.REDIS_URL) {
  if (process.env.NODE_ENV === 'production') {
    logger.fatal('Worker requires Redis in production');
    process.exit(1);
  }
  logger.info('Worker waiting for Redis configuration');
  const timer = setInterval(() => {}, 60_000);
  const stop = () => {
    clearInterval(timer);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
} else {
  const connection = createRedisConnection(config.REDIS_URL);
  connection.on('error', () => logger.error('Redis connection error'));
  const worker = new Worker(
    QUEUE_NAMES.health,
    async (job) => {
      if (job.name !== 'ping') throw new Error('Unsupported job');
      return { status: 'ok' };
    },
    { connection },
  );
  worker.on('ready', () => logger.info('Health worker ready'));
  worker.on('completed', () => logger.info('Health job completed'));
  worker.on('error', () => logger.error('Health worker connection error'));
  let stopping = false;
  let timer: NodeJS.Timeout | undefined;
  const origin = config.SHOPIFY_REFRESH_ORIGIN;
  const secret = config.SHOPIFY_REFRESH_SECRET;
  const stopSync = origin && secret && config.SHOPIFY_TRANSPORT === 'mock' && config.LIVE_SHOPIFY_WRITES === 'false'
    ? startSync(connection, origin, secret, logger) : undefined;
  if (origin && secret) {
    const endpoint = new URL('/api/v1/internal/shopify/refresh', origin);
    if (endpoint.protocol !== 'https:' && endpoint.hostname !== 'localhost')
      throw Error('Refresh API requires HTTPS');
    const poll = async () => {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(75000),
          headers: { Authorization: 'Bearer ' + secret },
        });
        if (!response.ok) throw Error('Refresh unavailable');
        const result = (await response.json()) as { checked: number; failed: number };
        if (result.failed) logger.warn({ failed: result.failed }, 'Store renewals need attention');
        else if (result.checked) logger.info({ checked: result.checked }, 'Store renewal pass completed');
      } catch {
        logger.warn('Store renewal pass unavailable. Retrying on the next interval.');
      } finally {
        if (!stopping) timer = setTimeout(() => void poll(), 60_000);
      }
    };
    logger.info('Store renewal scheduler enabled');
    void poll();
  }
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    await Promise.all([worker.close(), stopSync?.()]);
    connection.disconnect();
  };
  process.once('SIGTERM', () => {
    void stop();
  });
  process.once('SIGINT', () => {
    void stop();
  });
}
