import { randomUUID } from "node:crypto";
import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { Prisma, type PrismaClient } from "@relay/database";
import { findMembership } from "../organizations.js";
import { CatalogError } from "../catalog-error.js";
import { lock, record, preview } from "../listings.js";
import { calculatePrice, policySchema, policySnapshot } from "./money.js";
import { translateWithAI, generateMarketWithAI, aiConfigured } from "./translation.js";
import { marketRegion, marketLocale, marketCopyVersion, supportsMarketRules } from './market-copy.js';
import { createMarketCandidateBatch, createMarketCandidates } from './market-candidates.js';
import { referenceRate } from './exchange-rate.js';

const uuid = z.string().uuid(),
  rev = z.number().int().positive();
const details = {
  prices: true,
  store: {
    select: { domain: true, currency: true, status: true, simulation: true, contentRegion: true },
  },
} as const;
const text = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(10000),
  })
  .strict();
const fail = (status: number, code: string, message: string): never => {
  throw new CatalogError(status, code, message);
};
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const p = schema.safeParse(value);
  if (!p.success)
    return fail(422, "INVALID_INPUT", "Check the regional settings.");
  return p.data;
}
// Exact, reviewed phrases only. Unknown text requires a merchant-supplied translation.
const phrases: Record<string, Record<string, string>> = {
  es: {
    "Cotton shirt": "Camisa de algodón",
    "Soft cotton": "Algodón suave",
    "": "",
    "Everyday tee": "Camiseta diaria",
  },
  fr: {
    "Cotton shirt": "Chemise en coton",
    "Soft cotton": "Coton doux",
    "": "",
    "Everyday tee": "T-shirt quotidien",
  },
};
export function simulateTranslation(
  source: z.infer<typeof text>,
  locale: string,
) {
  const lang = phrases[locale];
  if (
    !lang ||
    !Object.hasOwn(lang, source.title) ||
    !Object.hasOwn(lang, source.description)
  )
    return fail(
      422,
      "TRANSLATION_UNAVAILABLE",
      "Enter a translation for this text or use a supported sample phrase.",
    );
  return { title: lang[source.title]!, description: lang[source.description]! };
}
type Candidate = {
  id: string;
  productRevision: number;
  listingRevision: number;
  candidate: unknown;
  state: string;
  locale: string;
  templateVersion: string;
  provider: string;
  source: unknown;
  listingId: string;
};
export function regionalRoutes(
  db: PrismaClient,
  simulation: boolean,
  includeLive = false,
): ExpressRouter {
  const r = Router({ mergeParams: true });
  const storeScope = includeLive ? {} : { simulation };
  r.use(async (req, res, next) => {
    const m = await findMembership(
      db,
      String(req.params.id),
      req.identity!.userId,
    );
    if (!m) return fail(404, "NOT_FOUND", "Workspace not found.");
    if (req.method !== "GET" && m.role === "VIEWER")
      return fail(403, "FORBIDDEN", "Editing access required.");
    res.locals.member = m;
    res.set("Cache-Control", "no-store");
    next();
  });
  r.post('/stores/:storeId/exchange-rate', async (req, res) => {
    const { organizationId: org, role } = res.locals.member as { organizationId: string; role: string };
    if (!['OWNER', 'ADMIN'].includes(role)) return fail(403, 'FORBIDDEN', 'Exchange rates require an owner or admin.');
    const id = parse(uuid, req.params.storeId);
    const [store, workspace] = await Promise.all([
      db.store.findFirst({ where: { organizationId: org, id, ...storeScope } }),
      db.organization.findUnique({ where: { id: org }, select: { baseCurrency: true } }),
    ]);
    if (!store || !workspace) return fail(404, 'NOT_FOUND', 'Store not found.');
    res.json(await referenceRate(workspace.baseCurrency, store.currency));
  });
  r.post('/stores/:storeId/pricing/apply', async (req, res) => {
    const { organizationId: org, role } = res.locals.member as { organizationId: string; role: string };
    if (!['OWNER', 'ADMIN'].includes(role)) return fail(403, 'FORBIDDEN', 'Store pricing requires an owner or admin.');
    const id = parse(uuid, req.params.storeId);
    const input = parse(z.object({ version: rev, after: uuid.nullable().default(null),
      replaceOverrides: z.boolean().default(false) }).strict(), req.body);
    const store = await db.store.findFirst({ where: { organizationId: org, id, ...storeScope } });
    const p = await db.regionalPolicy.findUnique({ where: { organizationId_storeId: { organizationId: org, storeId: id } } });
    const policy = p && policySnapshot({ ...(p.policy as object), version: p.version });
    if (!store || !policy || policy.version !== input.version || policy.currency !== store.currency)
      return fail(409, 'POLICY', 'Reload the current store pricing policy.');
    const rows = await db.productListing.findMany({ where: { organizationId: org, storeId: id, enabled: true,
      product: { archivedAt: null }, ...(input.after ? { id: { gt: input.after } } : {}) },
      orderBy: { id: 'asc' }, take: 11, select: { id: true, productId: true } });
    let applied = 0, skipped = 0, replaced = 0;
    for (const row of rows.slice(0, 10)) {
      const result = await db.$transaction(async tx => {
        const [locked] = await tx.$queryRaw<{ revision: number }[]>`SELECT revision FROM products WHERE organization_id=${org}::uuid AND id=${row.productId}::uuid AND archived_at IS NULL FOR UPDATE`;
        if (!locked) return false;
        const [currentPolicy] = await tx.$queryRaw<{ version: number }[]>`SELECT version FROM regional_policies WHERE organization_id=${org}::uuid AND store_id=${id}::uuid FOR SHARE`;
        if (currentPolicy?.version !== policy.version) return fail(409, 'POLICY', 'Store pricing changed. Restart the update.');
        const product = await tx.product.findFirstOrThrow({ where: { organizationId: org, id: row.productId }, include: { variants: { where: { retiredLabel: null } } } });
        const listing = await tx.productListing.findFirst({ where: { organizationId: org, id: row.id, storeId: id, enabled: true }, include: details });
        if (!listing || product.baseCurrency !== policy.baseCurrency) return null;
        const overrideCount = input.replaceOverrides ? await tx.listingPrice.updateMany({
          where: { organizationId: org, productId: row.productId, listingId: row.id, price: { not: null },
            variant: { retiredLabel: null } },
          data: { price: null },
        }) : { count: 0 };
        if (!overrideCount.count && policySnapshot(listing.pricingPolicy)?.version === policy.version) return null;
        await tx.productListing.updateMany({ where: { organizationId: org, id: row.id },
          data: { pricingPolicy: policy as Prisma.InputJsonValue, desiredRevision: { increment: 1 } } });
        const updated = await tx.productListing.findFirstOrThrow({ where: { organizationId: org, id: row.id }, include: details });
        await record(tx, product, [updated], req.identity!.userId, 'listing.pricing');
        return { replaced: overrideCount.count };
      });
      if (result) { applied++; replaced += result.replaced; } else skipped++;
    }
    res.json({ applied, skipped, replaced, next: rows.length > 10 ? rows[9]!.id : null });
  });
  r.get("/", async (req, res) => {
    const org = res.locals.member.organizationId as string;
    const after =
      req.query.after === undefined ? null : parse(uuid, req.query.after);
    const candidateAfter = req.query.candidateAfter === undefined ? null : parse(uuid, req.query.candidateAfter);
    const storesQuery = db.$queryRaw<
      {
        id: string;
        domain: string;
        currency: string;
        contentRegion: string | null;
        version: number | null;
        policy: unknown;
      }[]
    >`SELECT s.id,s.domain,s.currency,s.content_region AS "contentRegion",p.version,p.policy FROM stores s LEFT JOIN regional_policies p ON p.organization_id=s.organization_id AND p.store_id=s.id WHERE s.organization_id=${org}::uuid AND (${includeLive} OR s.simulation=${simulation}) ORDER BY s.domain LIMIT 100`;
    const listingsQuery = db.productListing.findMany({
      where: {
        organizationId: org,
        store: storeScope,
        product: { archivedAt: null },
        ...(after ? { id: { gt: after } } : {}),
      },
      include: {
        ...details,
        product: { include: { variants: { where: { retiredLabel: null }, orderBy: [{ position: "asc" }, { id: "asc" }] } } },
      },
      orderBy: { id: "asc" },
      take: 101,
    });
    const candidatesQuery = db.$queryRaw<
      Candidate[]
    >`SELECT c.id,c.product_revision AS "productRevision",c.listing_revision AS "listingRevision",c.candidate,c.source,c.listing_id AS "listingId",c.state,c.locale,c.provider,c.template_version AS "templateVersion",s.domain AS "storeDomain" FROM localization_candidates c JOIN product_listings l ON l.organization_id=c.organization_id AND l.id=c.listing_id JOIN stores s ON s.organization_id=l.organization_id AND s.id=l.store_id WHERE c.organization_id=${org}::uuid AND (${includeLive} OR s.simulation=${simulation}) AND (${candidateAfter}::uuid IS NULL OR c.id>${candidateAfter}::uuid) AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.organization_id=c.organization_id AND a.action='localization.delete.' || c.id::text) ORDER BY c.id ASC LIMIT 101`;
    const [stores, listings, candidates] = await Promise.all([storesQuery, listingsQuery, candidatesQuery]);
    res.json({
      stores,
      listings: listings.slice(0, 100).map((l) => preview(l.product, l)),
      next: listings.length > 100 ? listings[99]!.id : null,
      candidates: candidates.slice(0, 100),
      candidateNext: candidates.length > 100 ? candidates[99]!.id : null,
      aiConfigured: aiConfigured(),
    });
  });
  r.put('/stores/:storeId/content-region', async (req, res) => {
    const { organizationId: org, role } = res.locals.member as { organizationId: string; role: string };
    if (!['OWNER', 'ADMIN'].includes(role)) return fail(403, 'FORBIDDEN', 'Store regions require an owner or admin.');
    const id = parse(uuid, req.params.storeId);
    const { region } = parse(z.object({ region: marketRegion.nullable() }).strict(), req.body);
    await db.$transaction(async tx => {
      const updated = await tx.store.updateMany({ where: { id, organizationId: org, ...storeScope },
        data: { contentRegion: region } });
      if (!updated.count) return fail(404, 'NOT_FOUND', 'Store not found.');
      await tx.auditLog.create({ data: { organizationId: org, actorId: req.identity!.userId,
        action: 'store.content_region.' + id + '.' + (region ?? 'none') } });
    });
    res.json({ region });
  });
  // Process existing listings in pages. Future assignments and product edits generate candidates automatically.
  r.post('/stores/:storeId/content-region/generate', async (req, res) => {
    const { organizationId: org, role } = res.locals.member as { organizationId: string; role: string };
    if (!['OWNER', 'ADMIN'].includes(role)) return fail(403, 'FORBIDDEN', 'Generation requires an owner or admin.');
    const id = parse(uuid, req.params.storeId);
    const { after, provider } = parse(z.object({ after: uuid.nullable().default(null),
      provider: z.enum(['rules', 'ai']).default('rules') }).strict(), req.body);
    const store = await db.store.findFirst({ where: { id, organizationId: org, ...storeScope, status: 'connected' } });
    if (!store) return fail(404, 'NOT_FOUND', 'Connected store not found.');
    const region = marketRegion.safeParse(store.contentRegion);
    if (!region.success) return fail(422, 'REGION_REQUIRED', 'Choose a target region first.');
    if (provider === 'rules' && !supportsMarketRules(region.data)) return fail(422, 'AI_REQUIRED', 'This language requires AI generation or merchant-written copy.');
    if (provider === 'ai' && !aiConfigured()) return fail(503, 'AI_DISABLED', 'AI generation is not configured.');
    const pageSize = provider === 'ai' ? 1 : 50;
    const rows = await db.productListing.findMany({ where: { organizationId: org, storeId: id, enabled: true,
      product: { archivedAt: null }, ...(after ? { id: { gt: after } } : {}) }, orderBy: { id: 'asc' }, take: pageSize + 1,
      select: { id: true, productId: true, desiredRevision: true, product: { select: { revision: true, title: true, description: true } } } });
    if (provider === 'rules') {
      const listingIds = rows.slice(0, pageSize).map(row => row.id);
      const productIds = rows.slice(0, pageSize).map(row => row.productId);
      const created = listingIds.length ? await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM products WHERE organization_id=${org}::uuid
          AND id IN (${Prisma.join(productIds.map(productId => Prisma.sql`${productId}::uuid`))}) ORDER BY id FOR UPDATE`;
        const listings = await tx.productListing.findMany({
          where: { organizationId: org, storeId: id, id: { in: listingIds }, enabled: true },
          select: { id: true, storeId: true, desiredRevision: true, enabled: true, product: true },
        });
        return createMarketCandidateBatch(tx, org, listings.map(listing => ({ listing, product: listing.product })),
          req.identity!.userId, region.data);
      }) : 0;
      res.json({ created, next: rows.length > pageSize ? rows[pageSize - 1]!.id : null });
      return;
    }
    let created = 0;
    for (const row of rows.slice(0, pageSize)) {
        const locale = marketLocale(region.data);
        const source = { title: row.product.title, description: row.product.description };
        const duplicateWhere = { organizationId: org, listingId: row.id, locale, provider: 'regional-ai',
          templateVersion: 'market-copy-ai-v1', source: { equals: source },
          OR: [{ state: { not: 'PENDING' } }, { state: 'PENDING',
            listingRevision: row.desiredRevision, productRevision: row.product.revision }] };
        const existing = await db.localizationCandidate.findFirst({ where: duplicateWhere, select: { id: true } });
        if (existing) continue;
        const candidate = await generateMarketWithAI(source, locale);
        await db.$transaction(async tx => {
          const product = await lock(tx, org, row.productId, row.product.revision);
          const l = await tx.productListing.findFirst({ where: { organizationId: org, id: row.id, storeId: id, enabled: true }, include: { store: true } });
          if (!l || l.desiredRevision !== row.desiredRevision || l.store.contentRegion !== region.data)
            return fail(409, 'STALE', 'Listing or market changed. Retry generation.');
          const duplicate = await tx.localizationCandidate.findFirst({ where: duplicateWhere, select: { id: true } });
          if (duplicate) return;
          await tx.localizationCandidate.create({ data: { id: randomUUID(), organizationId: org, productId: row.productId,
            listingId: row.id, productRevision: product.revision, listingRevision: l.desiredRevision, locale,
            templateVersion: 'market-copy-ai-v1', provider: 'regional-ai', source, candidate, createdBy: req.identity!.userId } });
          created++;
        });
    }
    res.json({ created, next: rows.length > pageSize ? rows[pageSize - 1]!.id : null });
  });
  r.post('/products/:productId/listings/:listingId/market-copy', async (req, res) => {
    const { organizationId: org, role } = res.locals.member as { organizationId: string; role: string };
    if (!['OWNER', 'ADMIN'].includes(role)) return fail(403, 'FORBIDDEN', 'Generation requires an owner or admin.');
    const productId = parse(uuid, req.params.productId), id = parse(uuid, req.params.listingId);
    const input = parse(z.object({ productRevision: rev, expectedRevision: rev,
      provider: z.enum(['rules', 'ai', 'merchant']).default('rules'), copy: text.optional() })
      .strict().refine(v => (v.provider === 'merchant') === !!v.copy), req.body);
    let generated: z.infer<typeof text> | undefined;
    let expectedRegion: string | null = null;
    if (input.provider === 'ai') {
      const l = await db.productListing.findFirst({ where: { organizationId: org, productId, id, store: storeScope },
        include: { product: true, store: true } });
      if (!l || l.product.archivedAt || !l.enabled || l.store.status !== 'connected') return fail(404, 'NOT_FOUND', 'Listing not found.');
      const region = marketRegion.safeParse(l.store.contentRegion);
      if (!region.success) return fail(422, 'REGION_REQUIRED', 'Choose a target region first.');
      if (l.product.revision !== input.productRevision || l.desiredRevision !== input.expectedRevision)
        return fail(409, 'STALE', 'Reload the listing.');
      expectedRegion = region.data;
      generated = await generateMarketWithAI({ title: l.product.title, description: l.product.description }, marketLocale(region.data));
    }
    const created = await db.$transaction(async tx => {
      const product = await lock(tx, org, productId, input.productRevision);
      const l = await tx.productListing.findFirst({ where: { organizationId: org, productId, id, store: storeScope }, include: { store: true } });
      if (!l || !l.enabled || l.store.status !== 'connected') return fail(404, 'NOT_FOUND', 'Listing not found.');
      if (l.desiredRevision !== input.expectedRevision) return fail(409, 'STALE', 'Reload the listing.');
      const region = marketRegion.safeParse(l.store.contentRegion);
      if (!region.success) return fail(422, 'REGION_REQUIRED', 'Choose a target region first.');
      if (input.provider === 'rules' && !supportsMarketRules(region.data))
        return fail(422, 'AI_REQUIRED', 'This language requires AI generation or merchant-written copy.');
      if (input.provider === 'merchant' && input.copy) {
        await tx.localizationCandidate.create({ data: { id: randomUUID(), organizationId: org, productId, listingId: id,
          productRevision: product.revision, listingRevision: l.desiredRevision, locale: marketLocale(region.data),
          templateVersion: 'market-copy-v1', provider: 'regional-merchant', source: { title: product.title, description: product.description },
          candidate: input.copy, createdBy: req.identity!.userId } });
        return 1;
      }
      if (!generated) return createMarketCandidates(tx, product, [l], req.identity!.userId);
      if (region.data !== expectedRegion) return fail(409, 'STALE', 'Store region changed.');
      await tx.localizationCandidate.create({ data: { id: randomUUID(), organizationId: org, productId, listingId: id,
        productRevision: product.revision, listingRevision: l.desiredRevision, locale: marketLocale(region.data),
        templateVersion: 'market-copy-ai-v1', provider: 'regional-ai', source: { title: product.title, description: product.description },
        candidate: generated, createdBy: req.identity!.userId } });
      return 1;
    });
    res.status(201).json({ created });
  });
  r.put("/stores/:storeId/policy", async (req, res) => {
    const { organizationId: org, role } = res.locals.member as {
      organizationId: string;
      role: string;
    };
    if (!["OWNER", "ADMIN"].includes(role))
      return fail(
        403,
        "FORBIDDEN",
        "Store pricing requires an owner or admin.",
      );
    const id = parse(uuid, req.params.storeId);
    const input = parse(
      z
        .object({
          expectedVersion: z.number().int().nonnegative(),
          policy: policySchema,
        })
        .strict(),
      req.body,
    );
    if (Date.parse(input.policy.observedAt) > Date.now())
      return fail(
        422,
        "INVALID_RATE",
        "Rate timestamp cannot be in the future.",
      );
    const version = await db.$transaction(async (tx) => {
      const store = await tx.store.findFirst({
        where: { id, organizationId: org, ...storeScope },
      });
      if (!store) return fail(404, "NOT_FOUND", "Store not found.");
      const workspace = await tx.organization.findUniqueOrThrow({ where: { id: org }, select: { baseCurrency: true } });
      if (workspace.baseCurrency !== input.policy.baseCurrency)
        return fail(422, 'CURRENCY', 'Policy base currency must match the workspace.');
      if (store.currency !== input.policy.currency)
        return fail(422, "CURRENCY", "Policy currency must match the store.");
      await tx.$queryRaw`SELECT id FROM stores WHERE id=${id}::uuid AND organization_id=${org}::uuid FOR UPDATE`;
      const [old] = await tx.$queryRaw<
        { version: number }[]
      >`SELECT version FROM regional_policies WHERE organization_id=${org}::uuid AND store_id=${id}::uuid`;
      if ((old?.version ?? 0) !== input.expectedVersion)
        return fail(409, "STALE", "Reload the store policy.");
      const v = input.expectedVersion + 1;
      await tx.$executeRaw`INSERT INTO regional_policies(organization_id,store_id,version,policy) VALUES(${org}::uuid,${id}::uuid,${v},${JSON.stringify(input.policy)}::jsonb) ON CONFLICT(organization_id,store_id) DO UPDATE SET version=excluded.version,policy=excluded.policy,updated_at=now()`;
      await tx.auditLog.create({
        data: {
          organizationId: org,
          actorId: req.identity!.userId,
          action: "pricing.policy." + id + "." + v,
        },
      });
      return v;
    });
    res.json({ version });
  });
  r.post(
    "/products/:productId/listings/:listingId/pricing-preview",
    async (req, res) => {
      const org = res.locals.member.organizationId as string;
      const productId = parse(uuid, req.params.productId),
        id = parse(uuid, req.params.listingId);
      const l = await db.productListing.findFirst({
        where: {
          organizationId: org,
          productId,
          id,
          store: storeScope,
          product: { archivedAt: null },
        },
        include: { ...details, product: { include: { variants: { where: { retiredLabel: null } } } } },
      });
      if (!l) return fail(404, "NOT_FOUND", "Listing not found.");
      const [p] = await db.$queryRaw<
        { version: number; policy: unknown }[]
      >`SELECT version,policy FROM regional_policies WHERE organization_id=${org}::uuid AND store_id=${l.storeId}::uuid`;
      const policy = policySnapshot(
        p ? { ...(p.policy as object), version: p.version } : null,
      );
      if (
        !policy ||
        policy.currency !== l.store.currency ||
        policy.baseCurrency !== l.product.baseCurrency
      )
        return fail(409, "POLICY", "A matching store policy is required.");
      const variants = preview(l.product, l).variants.map((v) => ({
        id: v.id,
        label: v.label,
        price:
          v.override !== null ? v.price : calculatePrice(v.basePrice, policy),
      }));
      res.json({ version: policy.version, variants });
    },
  );
  r.post(
    "/products/:productId/listings/:listingId/pricing",
    async (req, res) => {
      const org = res.locals.member.organizationId as string,
        productId = parse(uuid, req.params.productId),
        id = parse(uuid, req.params.listingId);
      const input = parse(
        z
          .object({
            productRevision: rev,
            expectedRevision: rev,
            policyVersion: rev,
          })
          .strict(),
        req.body,
      );
      const result = await db.$transaction(
        async (tx) => {
          const product = await lock(tx, org, productId, input.productRevision);
          const where = {
            organizationId: org,
            productId,
            id,
            store: storeScope,
          };
          const l = await tx.productListing.findFirst({
            where,
            include: details,
          });
          if (!l) return fail(404, "NOT_FOUND", "Listing not found.");
          if (l.desiredRevision !== input.expectedRevision)
            return fail(409, "STALE", "Reload the listing.");
          const [p] = await tx.$queryRaw<
            { version: number; policy: unknown }[]
          >`SELECT version,policy FROM regional_policies WHERE organization_id=${org}::uuid AND store_id=${l.storeId}::uuid FOR SHARE`;
          const policy = policySnapshot(
            p ? { ...(p.policy as object), version: p.version } : null,
          );
          if (
            !policy ||
            p?.version !== input.policyVersion ||
            policy.currency !== l.store.currency ||
            policy.baseCurrency !== product.baseCurrency
          )
            return fail(
              409,
              "POLICY",
              "A matching current store policy is required.",
            );
          if (policySnapshot(l.pricingPolicy)?.version === policy.version) return preview(product, l);
          await tx.productListing.updateMany({
            where: { organizationId: org, productId, id },
            data: {
              pricingPolicy: policy as Prisma.InputJsonValue,
              desiredRevision: { increment: 1 },
            },
          });
          const updated = await tx.productListing.findFirstOrThrow({
            where,
            include: details,
          });
          await record(
            tx,
            product,
            [updated],
            req.identity!.userId,
            "listing.pricing",
          );
          return preview(product, updated);
        },
        { timeout: 30000 },
      );
      res.json({ listing: result });
    },
  );
  r.post(
    "/products/:productId/listings/:listingId/candidates",
    async (req, res) => {
      const org = res.locals.member.organizationId as string,
        productId = parse(uuid, req.params.productId),
        id = parse(uuid, req.params.listingId);
      const input = parse(
        z
          .object({
            productRevision: rev,
            expectedRevision: rev,
            locale: z.enum(["es", "fr"]),
            translation: text.optional(),
            provider: z.enum(["simulated", "ai"]).default("simulated"),
          })
          .strict(),
        req.body,
      );
      if (input.translation && input.provider === "ai")
        return fail(422, "INVALID_INPUT", "Choose one translation source.");
      if (
        input.provider === "ai" &&
        !["OWNER", "ADMIN"].includes(res.locals.member.role)
      )
        return fail(
          403,
          "FORBIDDEN",
          "AI generation requires an owner or admin.",
        );
      let generated: z.infer<typeof text> | undefined;
      if (input.provider === "ai") {
        const l = await db.productListing.findFirst({
          where: { organizationId: org, productId, id, store: storeScope },
          include: { ...details, product: { include: { variants: { where: { retiredLabel: null } } } } },
        });
        if (!l || l.product.archivedAt)
          return fail(404, "NOT_FOUND", "Listing not found.");
        if (
          l.product.revision !== input.productRevision ||
          l.desiredRevision !== input.expectedRevision
        )
          return fail(409, "STALE", "Reload the listing.");
        generated = await translateWithAI(
          { title: l.product.title, description: l.product.description },
          input.locale,
        );
      }
      const candidateId = randomUUID();
      await db.$transaction(async (tx) => {
        const product = await lock(tx, org, productId, input.productRevision);
        const l = await tx.productListing.findFirst({
          where: { organizationId: org, productId, id, store: storeScope },
          include: details,
        });
        if (!l) return fail(404, "NOT_FOUND", "Listing not found.");
        if (l.desiredRevision !== input.expectedRevision)
          return fail(409, "STALE", "Reload the listing.");
        const source = {
          title: product.title,
          description: product.description,
        };
        const candidate =
          input.translation ??
          generated ??
          simulateTranslation(source, input.locale);
        await tx.$executeRaw`INSERT INTO localization_candidates(id,organization_id,product_id,listing_id,product_revision,listing_revision,locale,template_version,provider,source,candidate,created_by) VALUES(${candidateId}::uuid,${org}::uuid,${productId}::uuid,${id}::uuid,${product.revision},${l.desiredRevision},${input.locale},'translation-v1',${input.translation ? "merchant" : input.provider},${JSON.stringify(source)}::jsonb,${JSON.stringify(candidate)}::jsonb,${req.identity!.userId}::uuid)`;
      });
      res.status(201).json({ id: candidateId });
    },
  );
  // Retain reviewed candidates as audit records. The deletion marker
  // removes it from review without requiring table DELETE privileges.
  r.delete("/candidates/:candidateId", async (req, res) => {
    const { organizationId: org, role } = res.locals.member as { organizationId: string; role: string };
    if (!["OWNER", "ADMIN"].includes(role)) return fail(403, "FORBIDDEN", "Deleting reviews requires an owner or admin.");
    const id = parse(uuid, req.params.candidateId);
    await db.$transaction(async tx => {
      const [candidate] = await tx.$queryRaw<{ state: string }[]>`SELECT c.state
        FROM localization_candidates c
        JOIN product_listings l ON l.organization_id=c.organization_id AND l.id=c.listing_id
        JOIN stores s ON s.organization_id=l.organization_id AND s.id=l.store_id
        WHERE c.organization_id=${org}::uuid AND c.id=${id}::uuid
          AND (${includeLive} OR s.simulation=${simulation}) FOR UPDATE OF c`;
      if (!candidate) return fail(404, "NOT_FOUND", "Candidate not found.");
      if (!["APPROVED", "REJECTED"].includes(candidate.state))
        return fail(409, "STATE", "Only approved or rejected reviews can be deleted.");
      const action = "localization.delete." + id;
      const existing = await tx.auditLog.findFirst({ where: { organizationId: org, action }, select: { id: true } });
      if (!existing) await tx.auditLog.create({ data: { organizationId: org, actorId: req.identity!.userId, action } });
    });
    res.json({ deleted: true });
  });
  r.post("/candidates/:candidateId/:decision", async (req, res) => {
    const { organizationId: org, role } = res.locals.member as {
      organizationId: string;
      role: string;
    };
    if (!["OWNER", "ADMIN"].includes(role))
      return fail(
        403,
        "FORBIDDEN",
        "Translation approval requires an owner or admin.",
      );
    const id = parse(uuid, req.params.candidateId),
      decision = parse(z.enum(["approve", "reject"]), req.params.decision);
    await db.$transaction(
      async (tx) => {
        const [c] = await tx.$queryRaw<
          {
            productId: string;
            listingId: string;
            productRevision: number;
            listingRevision: number;
            candidate: unknown;
            state: string;
            provider: string;
            locale: string;
            templateVersion: string;
          }[]
        >`SELECT product_id AS "productId",listing_id AS "listingId",product_revision AS "productRevision",listing_revision AS "listingRevision",candidate,state,provider,locale,template_version AS "templateVersion" FROM localization_candidates WHERE organization_id=${org}::uuid AND id=${id}::uuid FOR UPDATE`;
        if (!c) return fail(404, "NOT_FOUND", "Candidate not found.");
        if (c.state !== "PENDING")
          return fail(409, "STALE", "Candidate already reviewed.");
        if (decision === "approve") {
          if (c.provider === 'regional-rules' && c.templateVersion !== marketCopyVersion)
            return fail(409, 'STALE', 'Generate a new suggestion using the current regional rules.');
          const product = await lock(tx, org, c.productId, c.productRevision);
          const where = {
            organizationId: org,
            productId: c.productId,
            id: c.listingId,
            store: storeScope,
          };
          const l = await tx.productListing.findFirst({
            where,
            include: details,
          });
          if (!l) return fail(404, "NOT_FOUND", "Listing not found.");
          if (c.provider.startsWith('regional-')) {
            const region = marketRegion.safeParse(l.store.contentRegion);
            if (!region.success || marketLocale(region.data) !== c.locale)
              return fail(409, 'STALE', 'The store target market changed. Generate new copy.');
          }
          const [previous] = await tx.$queryRaw<
            { matches: boolean }[]
          >`SELECT EXISTS(
            SELECT 1 FROM localization_candidates WHERE organization_id=${org}::uuid
            AND listing_id=${c.listingId}::uuid AND state='APPROVED'
            AND candidate->>'title'=${l.titleOverride} AND candidate->>'description'=${l.descriptionOverride}
          ) AS matches`;
          if (
            l.desiredRevision !== c.listingRevision ||
            ((l.titleOverride !== null || l.descriptionOverride !== null) &&
              !previous?.matches)
          )
            return fail(
              409,
              "OVERRIDE",
              "Listing changed or has manual content overrides.",
            );
          const candidate = parse(text, c.candidate);
          await tx.productListing.updateMany({
            where: { organizationId: org, id: c.listingId },
            data: {
              titleOverride: candidate.title,
              descriptionOverride: candidate.description,
              desiredRevision: { increment: 1 },
            },
          });
          await record(
            tx,
            product,
            [
              await tx.productListing.findFirstOrThrow({
                where,
                include: details,
              }),
            ],
            req.identity!.userId,
            "listing.localized",
          );
        }
        await tx.$executeRaw`UPDATE localization_candidates SET state=${decision === "approve" ? "APPROVED" : "REJECTED"},reviewed_by=${req.identity!.userId}::uuid WHERE organization_id=${org}::uuid AND id=${id}::uuid`;
        await tx.auditLog.create({
          data: {
            organizationId: org,
            actorId: req.identity!.userId,
            action: "localization." + decision + "." + id,
          },
        });
      },
      { timeout: 30000 },
    );
    res.json({ state: decision === "approve" ? "APPROVED" : "REJECTED" });
  });
  return r;
}
