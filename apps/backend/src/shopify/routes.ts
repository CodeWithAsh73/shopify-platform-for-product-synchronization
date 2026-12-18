import { Router, type RequestHandler } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { PrismaClient } from '@relay/database';
import type { ServerConfig } from '@relay/config';
import { connections, authorize } from './connections.js';
import { fail, nonce } from './security.js';

const base = z
  .object({ domain: z.string().max(100), expectedRevision: z.number().int().nonnegative().default(0) })
  .strict();
const action = z.object({ expectedRevision: z.number().int().positive() }).strict();
const state = z.object({ state: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const uuid = z.string().uuid();
function parse<T>(schema: z.ZodType<T>, input: unknown) {
  const r = schema.safeParse(input);
  if (!r.success) fail(422, 'INVALID_INPUT', 'Check the connection details and try again.');
  return r.data;
}
export function storeRoutes(
  db: PrismaClient,
  c: ServerConfig,
): { router: Router; callback: RequestHandler; refresh: RequestHandler } {
  const router = Router({ mergeParams: true }),
    service = connections(db, c);
  const handler =
    (
      run: (a: { organizationId: string; userId: string }, body: unknown, id: string) => Promise<unknown>,
    ): RequestHandler =>
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const a = { organizationId: parse(uuid, req.params.id), userId: req.identity!.userId };
      await authorize(db, a, req.method !== 'GET');
      const result = await run(a, req.body, req.params.storeId ? parse(uuid, req.params.storeId) : '');
      res.json(result ?? { ok: true });
    };
  router.get(
    '/',
    handler((a) => service.list(a)),
  );
  router.post(
    '/connect/oauth',
    handler((a, body) => {
      const v = parse(base.extend({ legacy: z.boolean().default(false) }), body);
      return service.begin(a, v.domain, v.expectedRevision, v.legacy);
    }),
  );
  router.post(
    '/connect/complete',
    handler((a, body) => service.finish(a, parse(state, body).state)),
  );
  router.post(
    '/connect/manual',
    handler((a, body) => {
      if (c.SHOPIFY_TRANSPORT === 'mock') {
        const v = parse(base.extend({ fixture: z.enum(['valid', 'limited', 'mismatch', 'rejected']) }), body);
        return service.connect(
          a,
          v.domain,
          v.expectedRevision,
          'manual',
          'sim-' + (v.fixture === 'valid' ? nonce() : v.fixture),
        );
      }
      const v = parse(base.extend({ token: z.string().regex(/^[\x21-\x7e]{16,4096}$/) }), body);
      return service.connect(a, v.domain, v.expectedRevision, 'manual', v.token);
    }),
  );
  router.post(
    '/connect/client',
    handler((a, body) => {
      const v = parse(base, body);
      return service.connect(a, v.domain, v.expectedRevision, 'client', '');
    }),
  );
  for (const name of ['verify', 'disconnect']) {
    router.post(
      '/:storeId/' + name,
      handler((a, body, id) => service.change(a, id, parse(action, body).expectedRevision, name === 'disconnect')),
    );
  }
  const callback: RequestHandler = async (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    if (c.SHOPIFY_TRANSPORT !== 'live') fail(404, 'NOT_FOUND', 'No external callback in simulation.');
    const state = await service.callback(req.originalUrl.slice(req.originalUrl.indexOf('?') + 1));
    res.redirect(303, new URL('/#shopify=' + state, c.FRONTEND_ORIGIN).href);
  };
  const refresh: RequestHandler = async (req, res) => {
    const supplied = Buffer.from(req.get('Authorization') ?? ''),
      expected = Buffer.from('Bearer ' + c.SHOPIFY_REFRESH_SECRET);
    if (!c.SHOPIFY_REFRESH_SECRET || supplied.length !== expected.length || !timingSafeEqual(expected, supplied))
      fail(401, 'UNAUTHENTICATED', 'Worker authorization required.');
    res.set('Cache-Control', 'no-store').json(await service.refreshDue());
  };
  return { router, callback, refresh };
}
