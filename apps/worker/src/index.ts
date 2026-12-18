import { loadWorkspaceEnv, readServerConfig } from '@relay/config';
import { createRedisConnection, QUEUE_NAMES } from '@relay/queue';
import { Worker } from 'bullmq';
import pino from 'pino';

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
  const stop = () => { clearInterval(timer); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
} else {
  const connection = createRedisConnection(config.REDIS_URL);
  connection.on('error', () => logger.error('Redis connection error'));
  const worker = new Worker(QUEUE_NAMES.health, async job => {
    if (job.name !== 'ping') throw new Error('Unsupported job');
    return { status: 'ok' };
  }, { connection });
  worker.on('ready', () => logger.info('Health worker ready'));
  worker.on('completed', () => logger.info('Health job completed'));
  worker.on('error', () => logger.error('Health worker connection error'));
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await worker.close();
    connection.disconnect();
  };
  process.once('SIGTERM', () => { void stop(); });
  process.once('SIGINT', () => { void stop(); });
}

