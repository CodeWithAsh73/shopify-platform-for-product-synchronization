import { loadWorkspaceEnv, readServerConfig } from '@relay/config';
import { createDatabase } from '@relay/database';
import pino from 'pino';
import { createHttpServer } from './application.js';

loadWorkspaceEnv();
const config = readServerConfig();
const logger = pino({ level: config.LOG_LEVEL });
const db = createDatabase();
const dispatchDb = createDatabase('dispatch');
const { server, io } = createHttpServer(config, db, dispatchDb);
server.listen(config.PORT, () => logger.info({ port: config.PORT }, 'API listening'));
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  io.close();
  await Promise.all([db.$disconnect(), dispatchDb.$disconnect()]);
}
process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });

