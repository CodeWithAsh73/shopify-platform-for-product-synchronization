import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@relay/database';
import type { ServerConfig } from '@relay/config';
import { authorize } from './connections.js';
import { provider } from './provider.js';
import { fail, shopDomain, vault } from './security.js';

const uuid = z.string().uuid();
const input = z.object({
  domain: z.string().max(100), clientId: z.string().trim().min(1).max(256),
  clientSecret: z.string().min(8).max(512), token: z.string().min(16).max(4096).optional(),
  refreshToken: z.string().min(16).max(4096).optional(), expiresAt: z.string().datetime().optional(),
  mode: z.enum(['manual', 'client']), expectedRevision: z.number().int().nonnegative().default(0),
}).strict();
const revision = z.object({ expectedRevision: z.number().int().positive() }).strict();
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) fail(422, 'INVALID_INPUT', 'Check the store connection details.');
  return r.data;
}
const binding = (org: string, id: string, mode: string) => [org, id, mode, false].join(':');
const liveConfig = (c: ServerConfig) => ({ ...c, SHOPIFY_TRANSPORT: 'live' as const });
type Secrets = { token: string; refresh: string | null; clientId?: string; clientSecret?: string };

// All credential material stays on the server and is bound to the tenant and store.
export async function liveToken(db: PrismaClient, c: ServerConfig, org: string, id: string) {
  const store = await db.store.findFirst({ where: { organizationId: org, id, simulation: false, status: 'connected' } });
  if (!store) fail(409, 'STORE_OFFLINE', 'Reconnect this store.');
  const cred = await db.storeCredential.findFirst({ where: { organizationId: org, storeId: id } });
  if (!cred?.envelope || cred.keyVersion !== 1) fail(409, 'RECONNECT', 'Reconnect this store.');
  const box = vault(c);
  let secret: Secrets;
  try { secret = JSON.parse(box.open(cred.envelope, binding(org, id, store.mode))) as Secrets; }
  catch { fail(409, 'RECONNECT', 'Reconnect this store.'); }
  if (!secret.token) fail(409, 'RECONNECT', 'Reconnect this store.');
  if (cred.expiresAt && +cred.expiresAt <= Date.now() + 300000) {
    if (!secret.clientId || !secret.clientSecret || (store.mode !== 'client' && !secret.refresh))
      fail(409, 'RECONNECT', 'Authorization expired. Reconnect this store.');
    if (store.mode !== 'client' && cred.refreshUntil && +cred.refreshUntil <= Date.now())
      fail(409, 'RECONNECT', 'Refresh authorization expired. Reconnect this store.');
    const claim = await db.storeCredential.updateMany({
      where: { organizationId: org, storeId: id, revision: cred.revision,
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: new Date() } }] },
      data: { leaseUntil: new Date(Date.now() + 45000), revision: { increment: 1 } },
    });
    if (!claim.count) fail(503, 'RENEWING', 'Store authorization is being renewed. Try again.');
    const fence = { organizationId: org, storeId: id, revision: cred.revision + 1 };
    try {
      const adapter = provider({ ...liveConfig(c), SHOPIFY_CLIENT_ID: secret.clientId,
        SHOPIFY_CLIENT_SECRET: secret.clientSecret, SHOPIFY_OWNED_DOMAIN: store.domain });
      const grant = await adapter.grant(store.domain, store.mode === 'client' ? 'client' : 'refresh', secret.refresh ?? '');
      secret = { ...secret, token: grant.token, refresh: grant.refresh };
      const saved = await db.storeCredential.updateMany({ where: fence, data: {
        envelope: box.seal(JSON.stringify(secret), binding(org, id, store.mode)),
        expiresAt: grant.expiresAt, refreshUntil: grant.refreshUntil, leaseUntil: null,
      } });
      if (!saved.count) fail(409, 'STORE_CHANGED', 'Store authorization changed.');
      const info = await adapter.inspect(store.domain, grant.token);
      if (info.shopGid !== store.shopGid) fail(409, 'SHOP_MISMATCH', 'Store identity changed.');
    } catch (e) {
      await db.storeCredential.updateMany({ where: fence, data: { leaseUntil: null } });
      throw e;
    }
  }
  return { store, token: secret.token };
}

export function liveStoreRoutes(db: PrismaClient, c: ServerConfig): Router {
  const router = Router({ mergeParams: true });
  router.use(async (req, res, next) => {
    const org = parse(uuid, req.params.id);
    await authorize(db, { organizationId: org, userId: req.identity!.userId }, req.method !== 'GET');
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/', async (req, res) => {
    const rows = await db.store.findMany({ where: { organizationId: parse(uuid, (req.params as Record<string,string>).id), simulation: false },
      select: { id: true, domain: true, name: true, currency: true, mode: true, status: true,
        verifiedAt: true, revision: true, scopes: true, credentials: { select: { expiresAt: true } } } });
    res.json({ configured: !!c.SHOPIFY_CREDENTIAL_KEY, publishingEnabled: c.SHOPIFY_OWNER_PUBLISH_ENABLED === 'true', stores: rows.map(({ credentials, ...s }) =>
      ({ ...s, expiresAt: credentials[0]?.expiresAt ?? null })) });
  });
  router.post('/connect', async (req, res) => {
    const org = parse(uuid, (req.params as Record<string,string>).id), actor = req.identity!.userId;
    const v = parse(input, req.body), domain = shopDomain(v.domain), box = vault(c);
    if (v.mode === 'manual' && !v.token) fail(422, 'TOKEN_REQUIRED', 'Enter an offline Admin API token.');
    if ((v.refreshToken && !v.expiresAt) || (v.mode === 'client' && (v.refreshToken || v.expiresAt)))
      fail(422, 'INVALID_INPUT', 'Provide the token expiry when supplying a refresh token.');
    const old = await db.store.findUnique({ where: { organizationId_domain_simulation: {
      organizationId: org, domain, simulation: false,
    } } });
    if ((old?.revision ?? 0) !== v.expectedRevision) fail(409, 'STORE_CHANGED', 'Refresh the store list.');
    const adapter = provider({ ...liveConfig(c), SHOPIFY_CLIENT_ID: v.clientId,
      SHOPIFY_CLIENT_SECRET: v.clientSecret, SHOPIFY_OWNED_DOMAIN: domain });
    const grant = v.mode === 'client' ? await adapter.grant(domain, 'client') :
      { token: v.token!, refresh: v.refreshToken ?? null, expiresAt: v.expiresAt ? new Date(v.expiresAt) : null, refreshUntil: null };
    const { shopGid, ...info } = await adapter.inspect(domain, grant.token);
    if (old && old.shopGid !== shopGid) fail(409, 'SHOP_MISMATCH', 'Store identity changed.');
    const id = old?.id ?? randomUUID();
    const envelope = box.seal(JSON.stringify({ token: grant.token, refresh: grant.refresh,
      clientId: v.clientId, clientSecret: v.clientSecret }), binding(org, id, v.mode));
    try {
      await db.$transaction(async tx => {
        await authorize(tx, { organizationId: org, userId: actor });
        if (old) {
          const changed = await tx.store.updateMany({ where: { organizationId: org, id, revision: v.expectedRevision },
            data: { ...info, mode: v.mode, status: 'connected', verifiedAt: new Date(), revision: { increment: 1 } } });
          if (!changed.count) fail(409, 'STORE_CHANGED', 'Refresh the store list.');
          const saved = await tx.storeCredential.updateMany({ where: { organizationId: org, storeId: id },
            data: { envelope, keyVersion: 1, expiresAt: grant.expiresAt, refreshUntil: grant.refreshUntil,
              leaseUntil: null, revision: { increment: 1 } } });
          if (!saved.count) fail(409, 'STORE_CHANGED', 'Reconnect this store.');
        } else {
          await tx.store.create({ data: { id, organizationId: org, domain, simulation: false,
            shopGid, ...info, mode: v.mode, status: 'connected', verifiedAt: new Date() } });
          await tx.storeCredential.create({ data: { organizationId: org, storeId: id,
            envelope, expiresAt: grant.expiresAt, refreshUntil: grant.refreshUntil, keyVersion: 1 } });
        }
        await tx.auditLog.create({ data: { organizationId: org, actorId: actor, action: 'store.connected.' + id } });
      });
    } catch (e) {
      if (e && typeof e === 'object' && 'code' in e && e.code === 'P2002')
        fail(409, 'STORE_UNAVAILABLE', 'This store is already connected or the connection changed.');
      throw e;
    }
    res.status(201).json({ id });
  });
  router.post('/:storeId/verify', async (req, res) => {
    const org = parse(uuid, (req.params as Record<string,string>).id), id = parse(uuid, req.params.storeId);
    const v = parse(revision, req.body);
    const { store, token } = await liveToken(db, c, org, id);
    const info = await provider(liveConfig(c)).inspect(store.domain, token);
    if (info.shopGid !== store.shopGid) fail(409, 'SHOP_MISMATCH', 'Store identity changed.');
    const r = await db.store.updateMany({ where: { organizationId: org, id, simulation: false, revision: v.expectedRevision },
      data: { name: info.name, currency: info.currency, scopes: info.scopes, verifiedAt: new Date(), revision: { increment: 1 } } });
    if (!r.count) fail(409, 'STORE_CHANGED', 'Refresh the store list.');
    res.json({ ok: true });
  });
  router.post('/:storeId/disconnect', async (req, res) => {
    const org = parse(uuid, (req.params as Record<string,string>).id), id = parse(uuid, req.params.storeId);
    const v = parse(revision, req.body);
    await db.$transaction(async tx => {
      await authorize(tx, { organizationId: org, userId: req.identity!.userId });
      const changed = await tx.store.updateMany({ where: { organizationId: org, id, simulation: false, revision: v.expectedRevision },
        data: { status: 'disconnected', revision: { increment: 1 } } });
      if (!changed.count) fail(409, 'STORE_CHANGED', 'Refresh the store list.');
      await tx.storeCredential.updateMany({ where: { organizationId: org, storeId: id }, data: {
        envelope: null, expiresAt: null, refreshUntil: null, leaseUntil: null, revision: { increment: 1 },
      } });
      await tx.auditLog.create({ data: { organizationId: org, actorId: req.identity!.userId, action: 'store.disconnected.' + id } });
    });
    res.json({ ok: true });
  });
  return router;
}
