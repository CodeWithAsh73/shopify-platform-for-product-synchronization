import type { PrismaClient, Prisma } from "@relay/database";
import { z } from "zod";
import {
  project,
  outcome,
  type Destination,
  type Remote,
  type Result,
} from "./projection.js";

const uuid = z.string().uuid();
export const ticket = z
  .object({
    eventId: uuid,
    organizationId: uuid,
    storeId: uuid,
    listingId: uuid,
    revision: z.number().int().positive(),
    dispatch: z.number().int().positive(),
  })
  .strict();
type Ticket = z.infer<typeof ticket>;
type Tx = Prisma.TransactionClient;

// Reclaim expired handoffs too. The dispatch number fences old BullMQ deliveries.
export async function claim(db: PrismaClient) {
  return db.$queryRaw<Ticket[]>`WITH picked AS (
 SELECT e.id,l.store_id FROM outbox_events e
 JOIN product_listings l ON l.id=e.aggregate_id AND l.organization_id=e.organization_id
 JOIN stores s ON s.id=l.store_id AND s.organization_id=l.organization_id
 WHERE e.type LIKE 'listing.%' AND e.payload->>'simulation'='true' AND s.simulation
 AND e.state IN ('PENDING','LEASED','QUEUED','RETRY') AND e.available_at<=now()
 AND (s.sync_after IS NULL OR s.sync_after<=now())
 ORDER BY e.available_at,e.id LIMIT 16 FOR UPDATE OF e SKIP LOCKED
 )
 UPDATE outbox_events e SET state='LEASED',available_at=now()+interval '2 minutes',
 dispatch_no=e.dispatch_no+1 FROM picked WHERE e.id=picked.id
 RETURNING e.id AS "eventId",e.organization_id AS "organizationId",picked.store_id AS "storeId",
 e.aggregate_id AS "listingId",e.revision,e.dispatch_no AS dispatch`;
}
export async function acknowledge(db: PrismaClient, items: Ticket[]) {
  return db.$executeRaw`UPDATE outbox_events e SET state='QUEUED',dispatched_at=now()
 FROM jsonb_to_recordset(${JSON.stringify(items)}::jsonb) t("eventId" uuid,"organizationId" uuid,"listingId" uuid,"storeId" uuid,revision int,dispatch int)
 WHERE e.id=t."eventId" AND e.organization_id=t."organizationId" AND e.aggregate_id=t."listingId"
 AND e.payload->>'storeId'=t."storeId"::text AND e.revision=t.revision
 AND e.dispatch_no=t.dispatch AND e.state='LEASED'`;
}
type Context = Destination & {
  latest: number;
  attempts: number;
  remote: Remote | null;
  throttled: boolean;
};
async function lock(tx: Tx, t: Ticket) {
  const [row] = await tx.$queryRaw<
    Context[]
  >`SELECT l.id AS "listingId",l.product_id AS "productId",
 l.store_id AS "storeId",l.organization_id AS "organizationId",l.enabled,l.desired_revision AS latest,
 l.applied_revision AS applied,p.revision AS "productRevision",p.archived_at IS NOT NULL AS archived,
 e.revision,e.attempts,e.check_only AS "checkOnly",s.currency,s.sync_after>now() AS throttled,
 (s.status='connected' AND 'write_products'=ANY(s.scopes) AND EXISTS (
   SELECT 1 FROM store_credentials c WHERE c.store_id=s.id AND c.organization_id=s.organization_id
   AND c.envelope IS NOT NULL AND (c.expires_at IS NULL OR c.expires_at>now()))) AS connected,
 EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id=e.organization_id
   AND m.user_id=v.actor_id AND m.role IN ('OWNER','ADMIN','MANAGER')) AS authorized,
 v.snapshot,
 CASE WHEN r.listing_id IS NOT NULL THEN jsonb_build_object('externalId',r.external_id,'revision',r.revision,'document',r.document) END AS remote
 FROM outbox_events e
 JOIN product_listings l ON l.organization_id=e.organization_id AND l.id=e.aggregate_id
 JOIN products p ON p.organization_id=l.organization_id AND p.id=l.product_id
 JOIN stores s ON s.organization_id=l.organization_id AND s.id=l.store_id
 JOIN listing_versions v ON v.listing_id=l.id AND v.organization_id=l.organization_id AND v.revision=e.revision
 LEFT JOIN simulated_products r ON r.organization_id=l.organization_id AND r.listing_id=l.id AND r.store_id=s.id
 WHERE e.id=${t.eventId}::uuid AND e.organization_id=${t.organizationId}::uuid
 AND l.id=${t.listingId}::uuid AND s.id=${t.storeId}::uuid AND s.simulation
 AND e.payload->>'storeId'=s.id::text AND e.payload->>'productId'=p.id::text
 AND e.payload->>'listingId'=l.id::text AND e.payload->>'simulation'='true'
 AND e.revision=${t.revision} AND e.dispatch_no=${t.dispatch}
 AND e.type LIKE 'listing.%' AND e.state IN ('LEASED','QUEUED') AND e.available_at>now()
 AND l.publication_state='DRAFT'
 FOR UPDATE OF e,l,s`;
  return row;
}

// The fake destination is local to PostgreSQL. No HTTP or Redis call runs in this transaction.
async function apply(tx: Tx, t: Ticket, remote: Remote) {
  const count =
    await tx.$executeRaw`INSERT INTO simulated_products(organization_id,store_id,listing_id,external_id,revision,document)
 VALUES(${t.organizationId}::uuid,${t.storeId}::uuid,${t.listingId}::uuid,${remote.externalId},${t.revision},${JSON.stringify(remote.document)}::jsonb)
 ON CONFLICT (listing_id) DO UPDATE SET revision=excluded.revision,document=excluded.document
 WHERE simulated_products.organization_id=excluded.organization_id AND simulated_products.store_id=excluded.store_id
 AND simulated_products.external_id=excluded.external_id AND simulated_products.revision<=excluded.revision`;
  if (count !== 1) throw Error("Projection conflict");
  const [verified] = await tx.$queryRaw<
    { ok: boolean }[]
  >`SELECT document=${JSON.stringify(remote.document)}::jsonb AS ok FROM simulated_products
 WHERE organization_id=${t.organizationId}::uuid AND listing_id=${t.listingId}::uuid AND store_id=${t.storeId}::uuid
 AND external_id=${remote.externalId} AND revision=${t.revision}`;
  if (!verified?.ok) throw Error("Projection mismatch");
}

export async function deliver(
  db: PrismaClient,
  t: Ticket,
  fixture?: "RATE_LIMIT" | "TIMEOUT" | "UNAVAILABLE",
) {
  return db.$transaction(
    async (tx) => {
      const row = await lock(tx, t);
      if (!row) return "IGNORED";
      if (row.throttled && row.latest === row.revision) {
        await tx.$executeRaw`UPDATE outbox_events e SET state='RETRY',available_at=s.sync_after
    FROM stores s WHERE e.id=${t.eventId}::uuid AND e.organization_id=${t.organizationId}::uuid
    AND s.id=${t.storeId}::uuid AND s.organization_id=e.organization_id AND s.sync_after IS NOT NULL`;
        return "DEFERRED";
      }
      const plan =
        row.latest === row.revision
          ? project(row, row.remote)
          : { result: "SUPERSEDED" as const };
      let result: Result = plan.result;
      if (plan.write) {
        if (fixture !== "RATE_LIMIT" && fixture !== "UNAVAILABLE")
          await apply(tx, t, plan.write);
        // A timeout after the mock write leaves the mapping visible for lookup on redelivery.
        if (fixture) result = fixture;
      }
      const { state, delay } = outcome(result, row.attempts + 1);
      if (state === "SYNCED" || (state === "ARCHIVED" && !!row.remote)) {
        const count =
          await tx.$executeRaw`UPDATE product_listings SET applied_revision=${t.revision},verified_sync_at=now()
    WHERE id=${t.listingId}::uuid AND organization_id=${t.organizationId}::uuid
    AND store_id=${t.storeId}::uuid AND desired_revision=${t.revision}`;
        if (count !== 1) throw Error("Revision changed");
      }
      if (plan.write)
        await tx.$executeRaw`UPDATE stores SET sync_after=clock_timestamp()+make_interval(secs=>${result === "RATE_LIMIT" ? Math.max(10, delay) : 1}::int)
   WHERE organization_id=${t.organizationId}::uuid AND id=${t.storeId}::uuid`;
      await tx.$executeRaw`INSERT INTO sync_attempts(organization_id,event_id,dispatch_no,result)
   VALUES(${t.organizationId}::uuid,${t.eventId}::uuid,${t.dispatch},${result})`;
      const completed =
        await tx.$executeRaw`UPDATE outbox_events SET state=${state},last_result=${result},
   dispatched_at=coalesce(dispatched_at,now()),attempts=attempts+1,available_at=now()+make_interval(secs=>${delay}::int)
   WHERE id=${t.eventId}::uuid AND organization_id=${t.organizationId}::uuid AND dispatch_no=${t.dispatch}`;
      if (completed !== 1) throw Error("Dispatch changed");
      return state;
    },
    { timeout: 25000 },
  );
}
