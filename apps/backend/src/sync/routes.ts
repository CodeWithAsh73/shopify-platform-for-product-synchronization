import { timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { ServerConfig } from "@relay/config";
import type { PrismaClient } from "@relay/database";
import { findMembership } from "../organizations.js";
import { CatalogError } from "../catalog-error.js";
import { ticket, claim, acknowledge, deliver } from "./delivery.js";

function input<T>(schema: z.ZodType<T>, value: unknown) {
  const r = schema.safeParse(value);
  if (!r.success)
    throw new CatalogError(
      422,
      "INVALID_INPUT",
      "Check the synchronization request.",
    );
  return r.data;
}
const uuid = z.string().uuid();
const missing = () =>
  new CatalogError(404, "NOT_FOUND", "Sync job or workspace not found.");
const page = z.object({ before: uuid.optional() }).strict();

export async function jobs(
  db: PrismaClient,
  org: string,
  before: string | null,
) {
  const rows = await db.$queryRaw<
    { id: string }[]
  >`SELECT e.id,e.revision,e.state,e.last_result AS result,
 e.attempts,e.check_only AS "checkOnly",e.created_at AS "createdAt",e.available_at AS "availableAt",
 l.id AS "listingId",l.desired_revision AS desired,l.applied_revision AS applied,
 l.verified_sync_at AS "lastVerified",s.domain,s.status AS connection,l.enabled,
 p.archived_at IS NOT NULL AS archived,coalesce(l.title_override,p.title) AS title,
 r.external_id AS "externalId",
 COALESCE((SELECT jsonb_agg(a ORDER BY a."dispatchNo" DESC) FROM
 (SELECT dispatch_no AS "dispatchNo",result,created_at AS "createdAt" FROM sync_attempts
 WHERE organization_id=e.organization_id AND event_id=e.id ORDER BY dispatch_no DESC LIMIT 10) a),'[]') AS history
 FROM outbox_events e JOIN product_listings l ON e.organization_id=l.organization_id AND l.id=e.aggregate_id
 JOIN stores s ON s.organization_id=l.organization_id AND s.id=l.store_id
 JOIN products p ON p.organization_id=l.organization_id AND p.id=l.product_id
 LEFT JOIN simulated_products r ON r.organization_id=l.organization_id AND r.store_id=l.store_id AND r.listing_id=l.id
 WHERE e.organization_id=${org}::uuid AND e.type LIKE 'listing.%' AND s.simulation AND e.payload->>'simulation'='true'
 AND (${before}::uuid IS NULL OR (e.created_at,e.id)<(SELECT created_at,id FROM outbox_events
 WHERE organization_id=${org}::uuid AND id=${before}::uuid))
 ORDER BY e.created_at DESC,e.id DESC LIMIT 26`;
  return {
    jobs: rows.slice(0, 25),
    next: rows.length > 25 ? rows[24]!.id : null,
  };
}

export async function requestJob(
  db: PrismaClient,
  org: string,
  user: string,
  id: string,
  check: boolean,
) {
  await db.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<
      { state: string; revision: number; desired: number; role: string }[]
    >`SELECT e.state,e.revision,l.desired_revision AS desired,m.role::text AS role
 FROM outbox_events e JOIN product_listings l ON l.id=e.aggregate_id AND e.organization_id=l.organization_id
 JOIN stores s ON s.id=l.store_id AND s.organization_id=l.organization_id
 JOIN organization_members m ON m.organization_id=l.organization_id AND m.user_id=${user}::uuid
 WHERE e.id=${id}::uuid AND e.organization_id=${org}::uuid AND s.simulation
 AND e.type LIKE 'listing.%' AND e.payload->>'simulation'='true' FOR UPDATE OF e,l`;
    if (!row) throw missing();
    if (!["OWNER", "ADMIN", "MANAGER"].includes(row.role))
      throw new CatalogError(403, "FORBIDDEN", "Editing access required.");
    if (
      row.revision !== row.desired ||
      !(
        check
          ? ["SYNCED", "FAILED", "DRIFTED", "BLOCKED"]
          : ["FAILED", "DRIFTED", "BLOCKED"]
      ).includes(row.state)
    )
      throw new CatalogError(
        409,
        "JOB_CHANGED",
        "Refresh the job list and choose the latest revision.",
      );
    await tx.$executeRaw`UPDATE outbox_events SET state='PENDING',check_only=${check},attempts=0,last_result=NULL,
 available_at=now(),dispatched_at=NULL WHERE organization_id=${org}::uuid AND id=${id}::uuid`;
    await tx.$executeRaw`INSERT INTO audit_logs(id,organization_id,actor_id,action)
 VALUES(gen_random_uuid(),${org}::uuid,${user}::uuid,${(check ? "sync.reconcile." : "sync.retry.") + id})`;
  });
}

export function syncRoutes(db: PrismaClient, c: ServerConfig, dispatchDb: PrismaClient): { internal: Router; router: Router } {
  const internal = Router(),
    router = Router({ mergeParams: true });
  const enabled =
    c.SHOPIFY_TRANSPORT === "mock" && c.LIVE_SHOPIFY_WRITES === "false";
  internal.use((req, res, next) => {
    const secret = c.SHOPIFY_REFRESH_SECRET;
    const actual = Buffer.from(req.get("Authorization") ?? ""),
      expected = Buffer.from("Bearer " + secret);
    if (
      !secret ||
      expected.length !== actual.length ||
      !timingSafeEqual(expected, actual)
    )
      throw new CatalogError(
        401,
        "UNAUTHENTICATED",
        "Worker authorization required.",
      );
    if (!enabled)
      throw new CatalogError(403, "DISABLED", "Simulation is disabled.");
    res.set("Cache-Control", "no-store");
    next();
  });
  internal.post("/claim", async (_req, res) => {
    res.json({ tickets: await claim(dispatchDb) });
  });
  internal.post("/ack", async (req, res) => {
    res.json({
      count: await acknowledge(
        dispatchDb,
        input(z.array(ticket).min(1).max(16), req.body),
      ),
    });
  });
  internal.post("/deliver", async (req, res) => {
    res.json({ state: await deliver(dispatchDb, input(ticket, req.body)) });
  });
  router.use(async (req, res, next) => {
    const member = await findMembership(
      db,
      String(req.params.id),
      req.identity!.userId,
    );
    if (!member) throw missing();
    if (!enabled)
      throw new CatalogError(403, "DISABLED", "Simulation is disabled.");
    res.locals.org = member.organizationId;
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/jobs", async (req, res) => {
    const { before } = input(page, req.query);
    res.json(await jobs(db, res.locals.org, before ?? null));
  });
  router.post("/jobs/:jobId/:action", async (req, res) => {
    const action = input(z.enum(["retry", "reconcile"]), req.params.action);
    await requestJob(
      db,
      res.locals.org,
      req.identity!.userId,
      input(uuid, req.params.jobId),
      action === "reconcile",
    );
    res.status(202).json({ state: "PENDING" });
  });
  return { internal, router };
}
