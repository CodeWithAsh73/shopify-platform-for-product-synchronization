import { randomUUID, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { Prisma, type PrismaClient } from '@relay/database';
import type { ServerConfig } from '@relay/config';
import { findMembership } from '../organizations.js';
import { CatalogError } from '../catalog-error.js';
import { authorize } from './connections.js';
import { liveToken } from './live-stores.js';
import { liveAdapter, type LiveDraft } from './live-adapter.js';
import { fail } from './security.js';
import { provider } from './provider.js';
import { inventoryInput, inventoryRequest, inventoryPlan } from './inventory.js';

const uuid = z.string().uuid();
const publication = z.string().regex(/^gid:\/\/shopify\/Publication\/\d+$/);
const request = z.object({ expectedRevision: z.number().int().positive(), publicationId: publication.nullable(),
  preservePublished: z.boolean().optional(), inventory: inventoryInput.optional() }).strict()
  .refine(v => !v.preservePublished || !v.publicationId, 'Choose one publication mode.');
const ticket = z.object({ organizationId: uuid, listingId: uuid, dispatch: z.number().int().positive() }).strict();
type Ticket = z.infer<typeof ticket>;
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) fail(422, 'INVALID_INPUT', 'Check the publishing request.');
  return r.data;
}
function enabled(c: ServerConfig) {
  if (c.SHOPIFY_OWNER_PUBLISH_ENABLED !== 'true') fail(403, 'PUBLISH_DISABLED', 'Live publishing is disabled.');
}
function draft(value: unknown): LiveDraft {
  const s = z.object({
    id: uuid, title: z.string().min(1), description: z.string(),
    optionNames: z.array(z.string().min(1)).min(1).max(3).optional(),
    variants: z.array(z.object({ id: uuid, label: z.string().min(1), sku: z.string(),
      optionValues: z.array(z.string().min(1)).min(1).max(3).optional(),
      price: z.string().regex(/^\d{1,14}\.\d{6}$/) })).min(1).max(100),
  }).safeParse(value);
  if (!s.success) fail(422, 'PRICING', 'Complete the listing prices before sending.');
  return s.data;
}

export function publishingRoutes(db: PrismaClient, c: ServerConfig): Router {
  const router = Router({ mergeParams: true });
  router.use(async (req, res, next) => {
    const org = parse(uuid, req.params.id);
    if (!(await findMembership(db, org, req.identity!.userId))) fail(404, 'NOT_FOUND', 'Workspace not found.');
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/stores/:storeId/publications', async (req, res) => {
    enabled(c);
    const org = parse(uuid, (req.params as Record<string,string>).id);
    await authorize(db, { organizationId: org, userId: req.identity!.userId });
    const { store, token } = await liveToken(db, c, org, parse(uuid, req.params.storeId));
    if (!store.scopes.includes('write_publications'))
      fail(422, 'SCOPE_MISSING', 'Grant Shopify write_publications access to publish.');
    res.json({ publications: await liveAdapter(c, store.domain, token).publications() });
  });
  router.get('/stores/:storeId/locations', async (req, res) => {
    enabled(c);
    const org = parse(uuid, (req.params as Record<string,string>).id);
    await authorize(db, { organizationId: org, userId: req.identity!.userId });
    const { store, token } = await liveToken(db, c, org, parse(uuid, req.params.storeId));
    if (!store.scopes.includes('write_inventory') || !store.scopes.includes('read_locations'))
      fail(422, 'SCOPE_MISSING', 'Reconnect with Shopify inventory and location permissions.');
    res.json({ locations: await liveAdapter(c, store.domain, token).locations() });
  });
  router.get('/listings/:listingId', async (req, res) => {
    const row = await db.shopifyDelivery.findFirst({
      where: { organizationId: parse(uuid, (req.params as Record<string,string>).id), listingId: parse(uuid, req.params.listingId) },
      select: { state: true, result: true, revision: true, productGid: true, publicationId: true },
    });
    res.json({ delivery: row });
  });
  router.post('/listings/:listingId', async (req, res) => {
    enabled(c);
    const org = parse(uuid, (req.params as Record<string,string>).id), listingId = parse(uuid, req.params.listingId);
    const actor = req.identity!.userId, v = parse(request, req.body);
    await authorize(db, { organizationId: org, userId: actor });
    const result = await db.$transaction(async tx => {
      await authorize(tx, { organizationId: org, userId: actor });
      const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM product_listings
        WHERE organization_id=${org}::uuid AND id=${listingId}::uuid FOR UPDATE`;
      if (!locked) fail(404, 'NOT_FOUND', 'Listing not found.');
      const l = await tx.productListing.findFirst({ where: { organizationId: org, id: listingId },
        include: { store: true, product: true, versions: { where: { revision: v.expectedRevision }, take: 1 } } });
      if (!l || l.store.simulation || l.store.status !== 'connected' || !l.enabled || l.product.archivedAt)
        fail(409, 'LISTING_UNAVAILABLE', 'Choose an enabled listing for a connected live store.');
      if (l.desiredRevision !== v.expectedRevision || !l.versions[0])
        fail(409, 'REVISION_CONFLICT', 'Refresh the listing before sending.');
      const snapshot = draft(l.versions[0].snapshot);
      const prior = await tx.shopifyDelivery.findUnique({ where: { listingId } });
      const publicationId = v.preservePublished
        ? prior?.state === 'VERIFIED' && prior.productGid ? prior.publicationId : null
        : v.publicationId;
      if (!l.store.scopes.includes('write_products') || (publicationId && !l.store.scopes.includes('write_publications')))
        fail(422, 'SCOPE_MISSING', 'The store is missing the required Shopify permissions.');
      if (v.inventory && (!l.store.scopes.includes('write_inventory') || !l.store.scopes.includes('read_locations')))
        fail(422, 'SCOPE_MISSING', 'Reconnect with Shopify inventory and location permissions.');
      if (v.inventory?.quantities.some(q => !snapshot.variants.some(variant => variant.id === q.variantId)))
        fail(422, 'VARIANT_MISSING', 'Inventory must refer to variants in this listing.');
      if (!prior && l.appliedRevision > 0)
        fail(409, 'MAPPING_REQUIRED', 'This listing has a previous delivery. Its Shopify mapping needs review.');
      if (prior && ['PENDING','LEASED','PROCESSING','RETRY'].includes(prior.state)) {
        if (prior.revision === v.expectedRevision && prior.publicationId === publicationId && !v.inventory && !prior.inventoryRequest)
          return { state: prior.state };
        fail(409, 'DELIVERY_BUSY', 'Wait for the current delivery to finish.');
      }
      const fields = { revision: v.expectedRevision, requestedBy: actor, publicationId,
        state: 'PENDING', attempts: 0, availableAt: new Date(), leaseUntil: null, result: null,
        inventoryRequest: v.inventory ? { ...v.inventory, operationId: randomUUID() } : Prisma.DbNull,
        inventoryPlan: Prisma.DbNull,
        // A verified create is settled. Older workers also marked a missing
        // mapped product before starting a replacement.
        ...(prior && (prior.state === 'VERIFIED' || prior.result === 'REMOTE_MISSING')
          ? { createStarted: false } : {}) };
      if (prior) await tx.shopifyDelivery.update({ where: { listingId }, data: fields });
      else await tx.shopifyDelivery.create({ data: { listingId, organizationId: org, storeId: l.storeId, ...fields } });
      await tx.outboxEvent.create({ data: { organizationId: org, aggregateId: listingId, revision: v.expectedRevision,
        type: 'shopify.publish.requested', state: 'RECORDED', idempotencyKey: 'shopify-request:' + randomUUID(),
        payload: { listingId, storeId: l.storeId, publicationId, actorId: actor } } });
      await tx.auditLog.create({ data: { organizationId: org, actorId: actor, action: 'shopify.publish.requested.' + listingId } });
      return { state: 'PENDING' };
    }, { timeout: 15000 });
    res.status(202).json(result);
  });
  return router;
}

export async function claimLive(db: PrismaClient): Promise<Ticket[]> {
  return db.$queryRaw<Ticket[]>`WITH picked AS (
    SELECT listing_id FROM shopify_deliveries
    WHERE (state IN ('PENDING','RETRY') AND available_at<=now())
       OR (state IN ('LEASED','PROCESSING') AND lease_until<=now())
    ORDER BY available_at,listing_id LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE shopify_deliveries d SET state='LEASED',dispatch=d.dispatch+1,
    lease_until=now()+interval '3 minutes' FROM picked WHERE d.listing_id=picked.listing_id
    RETURNING d.organization_id AS "organizationId",d.listing_id AS "listingId",d.dispatch`;
}
export async function deliverLive(db: PrismaClient, c: ServerConfig, t: Ticket) {
  const fence = { organizationId: t.organizationId, listingId: t.listingId, dispatch: t.dispatch };
  const claimed = await db.shopifyDelivery.updateMany({ where: { ...fence, state: 'LEASED', leaseUntil: { gt: new Date() } },
    data: { state: 'PROCESSING', attempts: { increment: 1 } } });
  if (!claimed.count) return 'IGNORED';
  const job = await db.shopifyDelivery.findFirstOrThrow({ where: fence });
  async function finish(state: string, result: string) {
    await db.shopifyDelivery.updateMany({ where: { ...fence, state: 'PROCESSING' }, data: {
      state, result, leaseUntil: null, availableAt: new Date(Date.now() + Math.min(300000, 10000 * 2 ** job.attempts)),
    } });
    return state;
  }
  try {
    enabled(c);
    const l = await db.productListing.findFirst({ where: { organizationId: t.organizationId, id: t.listingId,
      storeId: job.storeId }, include: { product: true, store: true,
      versions: { where: { revision: job.revision }, take: 1 } } });
    if (!l || l.store.simulation || l.store.status !== 'connected' || !l.enabled || l.product.archivedAt)
      return await finish('BLOCKED', 'STORE_OFFLINE');
    if (l.desiredRevision !== job.revision) return await finish('SUPERSEDED', 'REVISION_CHANGED');
    await authorize(db, { organizationId: t.organizationId, userId: job.requestedBy });
    const { store, token } = await liveToken(db, c, t.organizationId, job.storeId);
    const info = await provider({ ...c, SHOPIFY_TRANSPORT: 'live' }).inspect(store.domain, token);
    if (info.shopGid !== store.shopGid || (job.publicationId && !info.scopes.includes('write_publications')) ||
      (job.inventoryRequest && (!info.scopes.includes('write_inventory') || !info.scopes.includes('read_locations'))))
      return await finish('BLOCKED', 'SCOPE_MISSING');
    const snapshot = draft(l.versions[0]?.snapshot);
    if (snapshot.id !== t.listingId) return await finish('BLOCKED', 'IDENTITY_MISMATCH');
    const map = z.record(z.string(), z.string()).parse(job.variantMap);
    const adapter = liveAdapter(c, store.domain, token);
    const inventory = job.inventoryRequest ? inventoryRequest.parse(job.inventoryRequest) : null;
    const retired = await db.productVariant.findMany({ where: {
      organizationId: t.organizationId, productId: l.productId, retiredLabel: { not: null },
    }, select: { id: true } });
    const previous = job.productGid && l.appliedRevision > 0
      ? await db.listingVersion.findFirst({ where: {
        organizationId: t.organizationId, listingId: t.listingId, revision: l.appliedRevision,
      }, select: { snapshot: true } }) : null;
    const previousOptions = z.object({ optionNames: z.array(z.string()).optional() }).safeParse(previous?.snapshot);
    const previousNames = previousOptions.success ? previousOptions.data.optionNames ?? ['Option'] : undefined;
    if (inventory && !(await adapter.locations()).some(l => l.id === inventory.locationId))
      return await finish('BLOCKED', 'LOCATION_MISMATCH');
    const result = await adapter.apply(snapshot, job.productGid, job.publicationId, map, async () => {
      const started = await db.shopifyDelivery.updateMany({ where: { ...fence, state: 'PROCESSING', createStarted: false },
        data: { createStarted: true } });
      if (!started.count) fail(409, 'CREATE_UNCONFIRMED', 'A previous create needs reconciliation.');
    }, new Set(retired.map(variant => variant.id)), previousNames);
    if (inventory) {
      // Save the product identity and the exact comparison values before inventory writes.
      const saved = await db.shopifyDelivery.updateMany({ where: { ...fence, state: 'PROCESSING' },
        data: { productGid: result.productGid, variantMap: result.variantMap, createStarted: false } });
      if (!saved.count) fail(409, 'DELIVERY_CHANGED', 'Delivery lease changed.');
      let plan = job.inventoryPlan ? inventoryPlan.parse(job.inventoryPlan) : null;
      if (!plan) {
        plan = await adapter.planInventory(inventory, result.variantMap);
        const stored = await db.shopifyDelivery.updateMany({ where: { ...fence, state: 'PROCESSING' },
          data: { inventoryPlan: plan } });
        if (!stored.count) fail(409, 'DELIVERY_CHANGED', 'Delivery lease changed.');
      }
      await adapter.applyInventory(inventory, plan, result.variantMap);
    }
    await db.$transaction(async tx => {
      const current = await tx.productListing.findFirst({ where: { organizationId: t.organizationId, id: t.listingId } });
      const changed = await tx.shopifyDelivery.updateMany({ where: { ...fence, state: 'PROCESSING' },
        data: { ...result, createStarted: false, state: current?.desiredRevision === job.revision ? 'VERIFIED' : 'SUPERSEDED',
          result: 'VERIFIED', leaseUntil: null } });
      if (!changed.count) fail(409, 'DELIVERY_CHANGED', 'Delivery lease changed.');
      if (current?.desiredRevision === job.revision)
        await tx.productListing.updateMany({ where: { organizationId: t.organizationId, id: t.listingId,
          desiredRevision: job.revision }, data: { appliedRevision: job.revision, verifiedSyncAt: new Date() } });
      await tx.auditLog.create({ data: { organizationId: t.organizationId, actorId: job.requestedBy,
        action: 'shopify.publish.verified.' + t.listingId } });
    });
    return 'VERIFIED';
  } catch (e) {
    const transient = e instanceof CatalogError && e.status === 503;
    const code = e instanceof CatalogError ? e.code : 'DELIVERY_FAILED';
    return finish(transient && job.attempts < 5 ? 'RETRY' : 'BLOCKED', code);
  }
}
export function publishingWorker(db: PrismaClient, c: ServerConfig): Router {
  const router = Router();
  router.use((req, res, next) => {
    const supplied = Buffer.from(req.get('Authorization') ?? ''), expected = Buffer.from('Bearer ' + c.SHOPIFY_REFRESH_SECRET);
    if (!c.SHOPIFY_REFRESH_SECRET || supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      throw new CatalogError(401, 'UNAUTHENTICATED', 'Worker authorization required.');
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.post('/claim', async (_req, res) => {
    res.json({ tickets: c.SHOPIFY_OWNER_PUBLISH_ENABLED === 'true' ? await claimLive(db) : [] });
  });
  router.post('/deliver', async (req, res) => {
    enabled(c);
    res.json({ state: await deliverLive(db, c, parse(ticket, req.body)) });
  });
  return router;
}
