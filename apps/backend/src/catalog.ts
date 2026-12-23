import { createHash } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Prisma, PrismaClient } from '@relay/database';
import { findMembership } from './organizations.js';

import { CatalogError } from './catalog-error.js';
import { listingRoutes, propagate } from './listings.js';
import { changeVariants } from './variants.js';
import { effectiveOptions, validateOptions } from './product-options.js';
export { CatalogError };
const uuid = z.string().uuid();
function organizationId(req: Request): string {
  const id = req.params['id'];
  return typeof id === 'string' ? id : '';
}
const variant = z.object({
  label: z.string().trim().min(1).max(100),
  sku: z.string().trim().max(100),
  price: z.string().regex(/^\d{1,14}(\.\d{1,6})?$/),
  optionValues: z.array(z.string().trim().min(1).max(30)).min(1).max(3).optional(),
}).strict();
const optionNames = z.array(z.string().trim().min(1).max(40)).min(1).max(3);
const createProduct = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10000).default(''),
  optionNames: optionNames.optional(),
  variants: z.array(variant).min(1).max(100).refine(
    items => new Set(items.map(item => item.label.toLowerCase())).size === items.length,
    'Variant labels must be unique.',
  ),
}).strict();
const editProduct = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10000),
  expectedRevision: z.number().int().positive(),
  optionNames: optionNames.optional(),
  variants: z.array(variant.extend({id:uuid.optional(), position: z.number().int().min(1).max(100).optional()})).min(1).max(100).optional(),
  retireVariantIds: z.array(uuid).max(100).optional(),
}).strict();
const archiveProduct = z.object({ expectedRevision: z.number().int().positive() }).strict();
type ProductWithVariants = Prisma.ProductGetPayload<{ include: { variants: true } }>;
function snapshot(product: ProductWithVariants) {
  return {
    id: product.id, title: product.title, description: product.description,
    baseCurrency: product.baseCurrency, revision: product.revision,
    optionNames: product.optionNames?.length ? product.optionNames : ['Option'],
    archivedAt: product.archivedAt?.toISOString() ?? null,
    variants: product.variants.slice().sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)).map(v => ({ id: v.id, label: v.label, sku: v.sku, price: v.price.toFixed(6),
      optionValues: effectiveOptions(product.optionNames, v.optionValues, v.label) })),
  };
}
export async function recordChange(tx: Prisma.TransactionClient, product: ProductWithVariants, actorId: string, type: string) {
  await tx.productVersion.create({ data: {
    organizationId: product.organizationId, productId: product.id, revision: product.revision,
    actorId, snapshot: snapshot(product),
  } });
  await tx.outboxEvent.create({ data: {
    organizationId: product.organizationId, aggregateId: product.id, revision: product.revision,
    type, idempotencyKey: product.id + ':' + product.revision,
    payload: { productId: product.id, revision: product.revision },
  } });
  await tx.auditLog.create({ data: { organizationId: product.organizationId, actorId, action: type } });
}
export function catalogRouter(db: PrismaClient, simulation=true, includeLive=false): Router {
  const router = Router({ mergeParams: true });
  router.use(async (req, res, next) => {
    const member = await findMembership(db, organizationId(req), req.identity!.userId);
    if (!member) { res.status(404).json({ code: 'NOT_FOUND', message: 'Workspace not found.' }); return; }
    if (req.method !== 'GET' && member.role === 'VIEWER') {
      res.status(403).json({ code: 'FORBIDDEN', message: 'Catalog editing permission required.' }); return;
    }
    next();
  });
  router.use(listingRoutes(db,simulation,includeLive));
  router.get('/', async (req, res) => {
    const cursor = req.query.cursor;
    if (cursor !== undefined && !uuid.safeParse(cursor).success) throw new CatalogError(422, 'INVALID_CURSOR', 'Invalid cursor.');
    const products = await db.product.findMany({
      where: { organizationId: organizationId(req), archivedAt: null, ...(typeof cursor === 'string' ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' }, take: 51, include: { variants: {where: { retiredLabel: null }, orderBy:[{position:'asc'}, {id:'asc'}]} },
    });
    const page = products.slice(0, 50);
    res.json({ products: page.map(snapshot), nextCursor: products.length > 50 ? page.at(-1)!.id : null });
  });
  router.post('/', async (req, res) => {
    const input = createProduct.safeParse(req.body);
    const key = req.get('Idempotency-Key');
    if (!input.success || !uuid.safeParse(key).success) throw new CatalogError(422, 'INVALID_INPUT', 'Valid product data and an idempotency key are required.');
    validateOptions(input.data.optionNames ?? [], input.data.variants);
    const orgId = organizationId(req);
    const requestHash = createHash('sha256').update(JSON.stringify(input.data)).digest('hex');
    const existing = async () => db.product.findUnique({ where: { organizationId_createKey: { organizationId: orgId, createKey: key! } }, include: { variants: { where: { retiredLabel: null } } } });
    const replay = (product: ProductWithVariants) => {
      if (product.requestHash !== requestHash) throw new CatalogError(409, 'KEY_CONFLICT', 'This request key was used for different product data.');
      return snapshot(product);
    };
    const prior = await existing();
    if (prior) { res.json({ product: replay(prior) }); return; }
    try {
      const product = await db.$transaction(async tx => {
        const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
        const created = await tx.product.create({ data: {
          organizationId: orgId, title: input.data.title, description: input.data.description,
          baseCurrency: org.baseCurrency, createKey: key!, requestHash,
          optionNames: input.data.optionNames ?? [],
          variants: { create: input.data.variants.map((v, i) => ({ ...v, position: i + 1, optionValues: v.optionValues ?? [] })) },
        }, include: { variants: true } });
        await recordChange(tx, created, req.identity!.userId, 'product.created');
        return created;
      });
      res.status(201).json({ product: snapshot(product) });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        const duplicate = await existing();
        if (duplicate) { res.json({ product: replay(duplicate) }); return; }
      }
      throw error;
    }
  });
  async function change(orgId: string, productId: string, revision: number, actorId: string,
    values: { title?: string; description?: string; archivedAt?: Date; optionNames?: string[] | undefined; variants?: z.infer<typeof editProduct>['variants']; retireVariantIds?: string[] | undefined }, type: string) {
    if (!uuid.safeParse(productId).success) throw new CatalogError(404, 'NOT_FOUND', 'Product not found.');
    const {variants, optionNames: names, retireVariantIds, ...fields}=values;
    return db.$transaction(async tx => {
      const current = await tx.product.findFirst({ where: { organizationId: orgId, id: productId } });
      if (!current) throw new CatalogError(404, 'NOT_FOUND', 'Product not found.');
      const result = await tx.product.updateMany({
        where: { organizationId: orgId, id: productId, revision, archivedAt: null },
        data: { ...fields, ...(names ? { optionNames: names } : {}), revision: { increment: 1 } },
      });
      if (!result.count) {
        const found = await tx.product.findFirst({ where: { organizationId: orgId, id: productId } });
        throw new CatalogError(found ? 409 : 404, found ? 'REVISION_CONFLICT' : 'NOT_FOUND',
          found ? 'Product changed or was archived. Reload before editing.' : 'Product not found.');
      }
      if (variants || names || retireVariantIds?.length) await changeVariants(tx, orgId, productId, variants ?? [],
        names ?? current.optionNames, retireVariantIds);
      const product = await tx.product.findFirstOrThrow({ where: { organizationId: orgId, id: productId }, include: { variants: {where: { retiredLabel: null }, orderBy:[{position:'asc'}, {id:'asc'}]} } });
      await recordChange(tx, product, actorId, type);
      await propagate(tx,product,actorId);
      return snapshot(product);
    },{timeout:30000});
  }
  router.patch('/:productId', async (req, res) => {
    const input = editProduct.safeParse(req.body);
    if (!input.success) throw new CatalogError(422, 'INVALID_INPUT', 'Invalid product data.');
    const { expectedRevision, ...values } = input.data;
    res.json({ product: await change(organizationId(req), req.params.productId as string, expectedRevision, req.identity!.userId, values, 'product.updated') });
  });
  router.post('/:productId/archive', async (req, res) => {
    const input = archiveProduct.safeParse(req.body);
    if (!input.success) throw new CatalogError(422, 'INVALID_INPUT', 'A valid revision is required.');
    res.json({ product: await change(organizationId(req), req.params.productId as string, input.data.expectedRevision, req.identity!.userId, { archivedAt: new Date() }, 'product.archived') });
  });
  return router;
}

