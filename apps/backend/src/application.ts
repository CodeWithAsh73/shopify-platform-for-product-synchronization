import express, { type Express, type RequestHandler, type ErrorRequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import pino from 'pino';
import { Redis } from 'ioredis';
import type { ServerConfig } from '@relay/config';
import type { PrismaClient } from '@relay/database';
import { createAuthenticator } from './auth.js';
import { organizationsRouter } from './organizations.js';
import { CatalogError, catalogRouter } from './catalog.js';
import { storeRoutes } from './shopify/routes.js';
import { liveStoreRoutes } from './shopify/live-stores.js';
import { publishingRoutes, publishingWorker } from './shopify/publishing.js';
import { devCheck } from './shopify/dev-check.js';
import { createDevDraft } from './shopify/dev-draft.js';
import { syncRoutes } from './sync/routes.js';
import { regionalRoutes } from './regional/routes.js';

export function createApp(config: ServerConfig, db: PrismaClient, authenticate: RequestHandler = createAuthenticator(config), dispatchDb: PrismaClient = db): Express {
  const app = express();
  const logger = pino({ level: config.LOG_LEVEL });
  app.disable('x-powered-by');
  app.use((helmet as unknown as () => RequestHandler)());
  app.use(cors({ origin: config.FRONTEND_ORIGIN, methods: ['GET','POST','PUT','PATCH','DELETE'], allowedHeaders: ['Authorization','Content-Type','Idempotency-Key'] }));
  app.use((req, res, next) => {
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.on('finish', () => logger.info({ requestId, method: req.method, status: res.statusCode }, 'request completed'));
    next();
  });
  app.use(express.json({ limit: '256kb' }));
  app.get('/health/live', (_req, res) => { res.json({ status: 'ok' }); });
  app.get('/health/ready', async (_req, res) => {
    const checks: Record<string, string> = { database: 'unconfigured', redis: 'unconfigured' };
    if (config.DATABASE_URL) {
      try { await db.$queryRaw`SELECT 1`; checks.database = 'ok'; } catch { checks.database = 'unavailable'; }
    }
    if (config.REDIS_URL) {
      const redis = new Redis(config.REDIS_URL, { lazyConnect: true, connectTimeout: 1500, maxRetriesPerRequest: 0, retryStrategy: () => null });
      redis.on('error', () => {});
      try { await redis.connect(); await redis.ping(); checks.redis = 'ok'; } catch { checks.redis = 'unavailable'; }
      finally { redis.disconnect(); }
    }
    const ready = Object.values(checks).every(value => value === 'ok');
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', checks });
  });
  const requireDatabase: RequestHandler = (_req, res, next) => {
    if (!config.DATABASE_URL) { res.status(503).json({ code: 'DATABASE_UNCONFIGURED', message: 'Database is not configured.' }); return; }
    next();
  };
  const stores = storeRoutes(db, config);
  const sync = syncRoutes(db, config, dispatchDb);
  app.use('/api/v1/internal/sync', requireDatabase, sync.internal);
  app.use('/api/v1/organizations/:id/sync', authenticate, requireDatabase, sync.router);
  app.use('/api/v1/organizations/:id/regional', authenticate, requireDatabase, regionalRoutes(db, config.SHOPIFY_TRANSPORT === 'mock', true));
  app.post('/api/v1/internal/shopify/refresh', requireDatabase, stores.refresh);
  app.post('/api/v1/internal/shopify/dev-check', devCheck(config));
  app.post('/api/v1/internal/shopify/dev-draft', requireDatabase, createDevDraft(db, config));
  app.get('/api/v1/shopify/oauth/callback', requireDatabase, stores.callback);
  app.use('/api/v1/organizations/:id/stores', authenticate, requireDatabase, stores.router);
  app.use('/api/v1/organizations/:id/live-stores', authenticate, requireDatabase, liveStoreRoutes(db, config));
  app.use('/api/v1/organizations/:id/shopify-publishing', authenticate, requireDatabase, publishingRoutes(db, config));
  app.use('/api/v1/internal/shopify-publishing', requireDatabase, publishingWorker(dispatchDb, config));
  app.use('/api/v1/organizations/:id/products', authenticate, requireDatabase, catalogRouter(db,config.SHOPIFY_TRANSPORT==='mock', true));
  app.use('/api/v1/organizations', authenticate, requireDatabase, organizationsRouter(db));
  const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
    if (res.headersSent) { next(error); return; }
    if (error instanceof CatalogError) { res.status(error.status).json({ code: error.code, message: error.message }); return; }
    if (typeof error === 'object' && error !== null && 'type' in error && error.type === 'entity.parse.failed') {
      res.status(400).json({ code: 'INVALID_JSON', message: 'Invalid JSON.' }); return;
    }
    const code = error instanceof Error && 'code' in error && typeof error.code === 'string'
      && /^P[0-9]{4}$/.test(error.code) ? error.code : undefined;
    logger.error({ event: 'request_failed', code }, 'Request failed');
    res.status(500).json({ code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' });
  };
  app.use(errorHandler);
  return app;
}

export function createHttpServer(config: ServerConfig, db: PrismaClient, dispatchDb: PrismaClient = db) {
  const server = createServer(createApp(config, db, undefined, dispatchDb));
  const io = new Server(server, { cors: { origin: config.FRONTEND_ORIGIN } });
  // Socket subscriptions will be enabled with tenant authorization in the sync phase.
  io.use((_socket, next) => next(new Error('Subscriptions are not enabled')));
  return { server, io };
}

