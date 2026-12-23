import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Prisma, PrismaClient } from '@relay/database';
import { CatalogError } from './catalog-error.js';
import { calculatePrice, policySnapshot } from './regional/money.js';
import { effectiveOptions } from './product-options.js';
import { createMarketCandidates } from './regional/market-candidates.js';

type Product = Prisma.ProductGetPayload<{ include: { variants: true } }>;
const details = {
  prices: true,
  store: { select: { domain: true, currency: true, status: true, simulation: true } },
} as const;
type Listing = Prisma.ProductListingGetPayload<{ include: typeof details }>;
type Tx = Prisma.TransactionClient;
const uuid = z.string().uuid();
function tenant(req: Request) {
  return parse(uuid, req.params.id);
}
const revision = z.number().int().positive();
const assignment = z
  .object({
    storeIds: z
      .array(uuid)
      .min(1)
      .max(50)
      .refine((a) => new Set(a).size === a.length),
    productRevision: revision,
  })
  .strict();
const changes = z
  .object({
    productRevision: revision,
    expectedRevision: revision,
    enabled: z.boolean().optional(),
    titleOverride: z.string().trim().min(1).max(200).nullable().optional(),
    descriptionOverride: z.string().max(10000).nullable().optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    prices: z
      .array(
        z
          .object({
            variantId: uuid,
            price: z
              .string()
              .regex(/^\d{1,14}(\.\d{1,6})?$/)
              .nullable(),
          })
          .strict(),
      )
      .max(100)
      .refine((a) => new Set(a.map((p) => p.variantId)).size === a.length)
      .optional(),
  })
  .strict()
  .refine(
    (a) =>
      a.enabled !== undefined ||
      a.titleOverride !== undefined ||
      a.descriptionOverride !== undefined ||
      !!a.prices?.length,
  );
function parse<T>(schema: z.ZodType<T>, data: unknown) {
  const v = schema.safeParse(data);
  if (!v.success)
    throw new CatalogError(422, 'INVALID_LISTING', 'Check the listing fields, prices and store selection.');
  return v.data;
}
function missing(): never {
  throw new CatalogError(404, 'NOT_FOUND', 'Product, variant or store not found.');
}
function stale(): never {
  throw new CatalogError(409, 'REVISION_CONFLICT', 'The product or listing changed. Reload before editing.');
}
export function preview(product: Product, l: Listing) {
  const policy = policySnapshot(l.pricingPolicy);
  const overrides = new Map(l.prices.map((p) => [p.variantId, p]));
  const variants = product.variants.slice().sort((a, b) => a.position - b.position).map((v) => {
    const p = overrides.get(v.id);
    const override = p?.price?.toFixed(6) ?? null;
    const matchingPolicy = policy && policy.baseCurrency === product.baseCurrency && policy.currency === l.store.currency;
    const inheritedPrice = matchingPolicy ? calculatePrice(v.price.toFixed(6), policy)
      : product.baseCurrency === l.store.currency ? v.price.toFixed(6) : null;
    const price =
      override !== null
        ? p?.currency === l.store.currency
          ? override
          : null
        : inheritedPrice;
    return {
      id: v.id,
      label: v.label,
      optionValues: effectiveOptions(product.optionNames, v.optionValues, v.label),
      sku: v.sku,
      basePrice: v.price.toFixed(6),
      override,
      overrideCurrency: p?.currency ?? null,
      inheritedPrice,
      price,
      priceSource: price === null ? 'missing' : override !== null ? 'manual'
        : policy && policy.baseCurrency === product.baseCurrency && policy.currency === l.store.currency
          ? 'policy' : 'catalog',
    };
  });
  return {
    id: l.id,
    storeId: l.storeId,
    domain: l.store.domain,
    productId: l.productId,
    productRevision: product.revision,
    optionNames: product.optionNames?.length ? product.optionNames : ['Option'],
    desiredRevision: l.desiredRevision,
    appliedRevision: l.appliedRevision,
    publicationState: l.publicationState,
    enabled: l.enabled,
    currency: l.store.currency,
    baseCurrency: product.baseCurrency,
    pricingPolicy: policy,
    titleOverride: l.titleOverride,
    descriptionOverride: l.descriptionOverride,
    title: l.titleOverride ?? product.title,
    description: l.descriptionOverride ?? product.description,
    variants,
    status: product.archivedAt
      ? 'Archived'
      : !l.enabled
        ? 'Paused'
        : l.store.status !== 'connected'
          ? 'Store offline'
          : variants.some((v) => v.price === null)
            ? 'Needs pricing'
            : 'Draft',
  };
}
export async function record(tx: Tx, product: Product, rows: Listing[], actorId: string, type: string) {
  if (!rows.length) return;
  const organizationId = product.organizationId,
    productId = product.id;
  await tx.listingVersion.createMany({
    data: rows.map((l) => ({
      organizationId,
      productId,
      listingId: l.id,
      revision: l.desiredRevision,
      actorId,
      productRevision: product.revision,
      snapshot: preview(product, l),
    })),
  });
  await tx.outboxEvent.createMany({
    data: rows.map((l) => ({
      organizationId,
      aggregateId: l.id,
      revision: l.desiredRevision,
      type,
      idempotencyKey: 'listing:' + l.id + ':' + l.desiredRevision,
      payload: {
        productId,
        storeId: l.storeId,
        listingId: l.id,
        revision: l.desiredRevision,
        simulation: l.store.simulation,
      },
    })),
  });
  await tx.auditLog.createMany({
    data: rows.map((l) => ({ organizationId, actorId, action: type + '.' + l.id + '.' + l.desiredRevision })),
  });
  if (type === 'listing.assigned' || type === 'listing.product_changed')
    await createMarketCandidates(tx, product, rows, actorId);
}
export async function propagate(tx: Tx, product: Product, actorId: string) {
  const where = { organizationId: product.organizationId, productId: product.id };
  const result = await tx.productListing.updateMany({
    where,
    data: { desiredRevision: { increment: 1 }, ...(product.archivedAt ? { enabled: false } : {}) },
  });
  if (!result.count) return;
  await record(
    tx,
    product,
    await tx.productListing.findMany({ where, include: details }),
    actorId,
    product.archivedAt ? 'listing.archived' : 'listing.product_changed',
  );
}
export async function lock(tx: Tx, org: string, id: string, rev: number) {
  // All writers serialize on the same master before inspecting regional revisions.
  const rows = await tx.$queryRaw<
    { revision: number }[]
  >`SELECT revision FROM public.products WHERE organization_id=${org}::uuid AND id=${id}::uuid AND archived_at IS NULL FOR UPDATE`;
  if (!rows[0]) missing();
  if (rows[0].revision !== rev) stale();
  return tx.product.findFirstOrThrow({
    where: { organizationId: org, id },
    include: { variants: { where: { retiredLabel: null }, orderBy: [{ position: 'asc' }, { id: 'asc' }] } },
  });
}
export function listingRoutes(db: PrismaClient, simulation: boolean, includeLive = false): Router {
  const router = Router({ mergeParams: true });
  router.get('/:productId/listings', async (req, res) => {
    const organizationId = tenant(req),
      productId = parse(uuid, req.params.productId);
    const product = await db.product.findFirst({
      where: { organizationId, id: productId, archivedAt: null },
      include: {
        variants: { where: { retiredLabel: null }, orderBy: [{ position: 'asc' }, { id: 'asc' }] },
        listings: { where: { organizationId, ...(includeLive ? {} : { store: { simulation } }) }, include: details },
      },
    });
    if (!product) missing();
    res
      .set('Cache-Control', 'no-store')
      .json({ revision: product.revision, listings: product.listings.map((l) => preview(product, l)) });
  });
  router.post('/:productId/assign', async (req, res) => {
    const organizationId = tenant(req),
      productId = parse(uuid, req.params.productId),
      input = parse(assignment, req.body);
    const count = await db.$transaction(
      async (tx) => {
        const product = await lock(tx, organizationId, productId, input.productRevision);
        const stores = await tx.store.findMany({
          where: {
            organizationId,
            id: { in: input.storeIds },
            ...(includeLive ? {} : { simulation }),
            status: 'connected',
            scopes: { has: 'write_products' },
            credentials: {
              some: {
                envelope: { not: null },
                OR: [{ refreshUntil: null }, { refreshUntil: { gt: new Date() } }],
              },
            },
          },
          select: { id: true, currency: true },
        });
        if (stores.length !== input.storeIds.length) missing();
        const existing = await tx.productListing.findMany({
          where: { organizationId, productId, storeId: { in: input.storeIds } },
          select: { storeId: true },
        });
        const assigned = new Set(existing.map((s) => s.storeId));
        const policies = await tx.regionalPolicy.findMany({ where: { organizationId, storeId: { in: input.storeIds } } });
        const byStore = new Map(policies.map(p => [p.storeId, policySnapshot({ ...(p.policy as object), version: p.version })]));
        const data = stores
          .filter((s) => !assigned.has(s.id))
          .map((s) => {
            const policy = byStore.get(s.id);
            return { organizationId, productId, storeId: s.id, id: randomUUID(),
              ...(policy && policy.baseCurrency === product.baseCurrency && policy.currency === s.currency
                ? { pricingPolicy: policy as Prisma.InputJsonValue } : {}) };
          });
        if (!data.length) return 0;
        await tx.productListing.createMany({ data });
        const rows = await tx.productListing.findMany({
          where: { organizationId, productId, id: { in: data.map((l) => l.id) } },
          include: details,
        });
        await record(tx, product, rows, req.identity!.userId, 'listing.assigned');
        return rows.length;
      },
      { timeout: 20000 },
    );
    res.status(count ? 201 : 200).json({ assigned: count });
  });
  router.patch('/:productId/listings/:listingId', async (req, res) => {
    const organizationId = tenant(req),
      productId = parse(uuid, req.params.productId),
      listingId = parse(uuid, req.params.listingId);
    const { productRevision, expectedRevision, prices, currency, ...fields } = parse(changes, req.body);
    const listing = await db.$transaction(
      async (tx) => {
        const product = await lock(tx, organizationId, productId, productRevision);
        const where = { organizationId, productId, id: listingId, ...(includeLive ? {} : { store: { simulation } }) };
        const old = await tx.productListing.findFirst({ where, include: details });
        if (!old) missing();
        if (old.desiredRevision !== expectedRevision || (prices?.length && currency !== old.store.currency))
          stale();
        if (fields.enabled === true && old.store.status !== 'connected')
          throw new CatalogError(409, 'STORE_OFFLINE', 'Reconnect the store before resuming.');
        if (prices?.some((p) => !product.variants.some((v) => v.id === p.variantId))) missing();
        const changed = await tx.productListing.updateMany({
          where: { organizationId, productId, id: listingId, desiredRevision: expectedRevision },
          data: {
            ...(fields.enabled !== undefined ? { enabled: fields.enabled } : {}),
            ...(fields.titleOverride !== undefined ? { titleOverride: fields.titleOverride } : {}),
            ...(fields.descriptionOverride !== undefined
              ? { descriptionOverride: fields.descriptionOverride }
              : {}),
            desiredRevision: { increment: 1 },
          },
        });
        if (!changed.count) stale();
        if (prices?.length) {
          const updated = await tx.$executeRaw`INSERT INTO listing_prices
            (organization_id, product_id, listing_id, variant_id, currency, price)
            SELECT ${organizationId}::uuid,${productId}::uuid,${listingId}::uuid,p."variantId",${old.store.currency},p.price
            FROM jsonb_to_recordset(${JSON.stringify(prices)}::jsonb) AS p("variantId" uuid,price numeric(20,6))
            ON CONFLICT(listing_id,variant_id) DO UPDATE SET price=EXCLUDED.price,currency=EXCLUDED.currency
            WHERE listing_prices.organization_id=EXCLUDED.organization_id AND listing_prices.product_id=EXCLUDED.product_id`;
          if (updated !== prices.length) stale();
        }
        const row = await tx.productListing.findFirstOrThrow({ where, include: details });
        await record(tx, product, [row], req.identity!.userId, 'listing.updated');
        return preview(product, row);
      },
      { timeout: 30000 },
    );
    res.json({ listing });
  });
  return router;
}
