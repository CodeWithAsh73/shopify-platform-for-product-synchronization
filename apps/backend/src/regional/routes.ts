import { randomUUID } from "node:crypto";
import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import type { PrismaClient, Prisma } from "@relay/database";
import { findMembership } from "../organizations.js";
import { CatalogError } from "../catalog-error.js";
import { lock, record, preview } from "../listings.js";
import { calculatePrice, policySchema, policySnapshot } from "./money.js";
import { translateWithAI, aiConfigured } from "./translation.js";

const uuid = z.string().uuid(),
  rev = z.number().int().positive();
const details = {
  prices: true,
  store: {
    select: { domain: true, currency: true, status: true, simulation: true },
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
  source: unknown;
  listingId: string;
};
export function regionalRoutes(
  db: PrismaClient,
  simulation: boolean,
): ExpressRouter {
  const r = Router({ mergeParams: true });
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
  r.get("/", async (req, res) => {
    const org = res.locals.member.organizationId as string;
    const after =
      req.query.after === undefined ? null : parse(uuid, req.query.after);
    const stores = await db.$queryRaw<
      {
        id: string;
        domain: string;
        currency: string;
        version: number | null;
        policy: unknown;
      }[]
    >`SELECT s.id,s.domain,s.currency,p.version,p.policy FROM stores s LEFT JOIN regional_policies p ON p.organization_id=s.organization_id AND p.store_id=s.id WHERE s.organization_id=${org}::uuid AND s.simulation=${simulation} ORDER BY s.domain LIMIT 100`;
    const listings = await db.productListing.findMany({
      where: {
        organizationId: org,
        store: { simulation },
        product: { archivedAt: null },
        ...(after ? { id: { gt: after } } : {}),
      },
      include: {
        ...details,
        product: { include: { variants: { orderBy: { id: "asc" } } } },
      },
      orderBy: { id: "asc" },
      take: 101,
    });
    const candidates = await db.$queryRaw<
      Candidate[]
    >`SELECT c.id,c.product_revision AS "productRevision",c.listing_revision AS "listingRevision",c.candidate,c.source,c.listing_id AS "listingId",c.state,c.locale FROM localization_candidates c JOIN product_listings l ON l.organization_id=c.organization_id AND l.id=c.listing_id JOIN stores s ON s.organization_id=l.organization_id AND s.id=l.store_id WHERE c.organization_id=${org}::uuid AND s.simulation=${simulation} ORDER BY c.created_at DESC LIMIT 100`;
    res.json({
      stores,
      listings: listings.slice(0, 100).map((l) => preview(l.product, l)),
      next: listings.length > 100 ? listings[99]!.id : null,
      candidates,
      aiConfigured: aiConfigured(),
    });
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
        where: { id, organizationId: org, simulation },
      });
      if (!store) return fail(404, "NOT_FOUND", "Store not found.");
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
          store: { simulation },
          product: { archivedAt: null },
        },
        include: { ...details, product: { include: { variants: true } } },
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
            store: { simulation },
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
          where: { organizationId: org, productId, id, store: { simulation } },
          include: { ...details, product: { include: { variants: true } } },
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
          where: { organizationId: org, productId, id, store: { simulation } },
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
          }[]
        >`SELECT product_id AS "productId",listing_id AS "listingId",product_revision AS "productRevision",listing_revision AS "listingRevision",candidate,state FROM localization_candidates WHERE organization_id=${org}::uuid AND id=${id}::uuid FOR UPDATE`;
        if (!c) return fail(404, "NOT_FOUND", "Candidate not found.");
        if (c.state !== "PENDING")
          return fail(409, "STALE", "Candidate already reviewed.");
        if (decision === "approve") {
          const product = await lock(tx, org, c.productId, c.productRevision);
          const where = {
            organizationId: org,
            productId: c.productId,
            id: c.listingId,
            store: { simulation },
          };
          const l = await tx.productListing.findFirst({
            where,
            include: details,
          });
          if (!l) return fail(404, "NOT_FOUND", "Listing not found.");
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
