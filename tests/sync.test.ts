import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createApp } from "../apps/backend/src/application.js";
import { readServerConfig } from "../packages/config/src/index.js";
import { createRedisConnection } from "../packages/queue/src/index.js";
import { startSync } from "../apps/worker/src/sync.js";
import { once } from "node:events";
import { Prisma, type PrismaClient } from "../packages/database/src/index.js";
import {
  acknowledge,
  claim,
  deliver,
} from "../apps/backend/src/sync/delivery.js";
import { jobs, requestJob } from "../apps/backend/src/sync/routes.js";
import {
  outcome,
  project,
  type Destination,
} from "../apps/backend/src/sync/projection.js";

async function throughRedis(db: PrismaClient, org: string, url: string) {
  const secret = randomBytes(32).toString("hex");
  const server = createServer(
    createApp(
      readServerConfig({
        NODE_ENV: "test",
        LOG_LEVEL: "silent",
        DATABASE_URL: "fixture",
        SHOPIFY_REFRESH_SECRET: secret,
        SHOPIFY_TRANSPORT: "mock",
        LIVE_SHOPIFY_WRITES: "false",
      }),
      db,
    ),
  );
  const redis = createRedisConnection(url);
  redis.on("error", () => {});
  try {
    await once(redis, "ready", { signal: AbortSignal.timeout(12000) });
  } catch {
    redis.disconnect();
    throw Error("Test Redis unavailable");
  }
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("no server");
  const logger = { warn: () => {} } as unknown as Parameters<
    typeof startSync
  >[3];
  const stop = startSync(
    redis,
    "http://localhost:" + address.port,
    secret,
    logger,
    "sync-qa-" + randomUUID(),
  );
  try {
    await expect
      .poll(
        async () =>
          (await jobs(db, org, null)).jobs.filter(
            (j) => "state" in j && j.state === "SYNCED",
          ).length,
        { interval: 500, timeout: 35000 },
      )
      .toBe(2);
  } finally {
    await stop();
    redis.disconnect();
    server.close();
  }
}

function adapter(target: PGlite | Transaction) {
  const sql = (s: TemplateStringsArray, args: unknown[]) => {
    const statement = Prisma.sql(s, ...args);
    return target.query(statement.text, statement.values);
  };
  return {
    $queryRaw: async (s: TemplateStringsArray, ...args: unknown[]) =>
      (await sql(s, args)).rows,
    $executeRaw: async (s: TemplateStringsArray, ...args: unknown[]) =>
      (await sql(s, args)).affectedRows,
    $transaction: (cb: (tx: PrismaClient) => Promise<unknown>) =>
      (target as PGlite).transaction((tx) => cb(adapter(tx))),
  } as unknown as PrismaClient;
}

it("bounds exponential retries and never promotes an unverified result", () => {
  expect(outcome("RATE_LIMIT", 1, 0)).toEqual({ state: "RETRY", delay: 10 });
  expect(outcome("UNAVAILABLE", 4, 0)).toEqual({ state: "RETRY", delay: 80 });
  expect(outcome("TIMEOUT", 5)).toEqual({ state: "FAILED", delay: 0 });
  const base = {
    authorized: true,
    connected: true,
    enabled: true,
    archived: false,
    applied: 0,
  } as Destination;
  expect(project({ ...base, connected: false }, null).result).toBe("OFFLINE");
  expect(project({ ...base, authorized: false }, null).result).toBe("ACCESS");
  expect(project({ ...base, enabled: false }, null).result).toBe("PAUSED");
  expect(project({ ...base, applied: 1 }, null).result).toBe("MISSING");
});

it(
  "dispatches and recovers two independent shops using the restricted API role",
  () => scenario(),
  120000,
);

const redisUrl = process.env.RELAY_TEST_REDIS_URL;
if (redisUrl) {
  it(
    "delivers two simulated stores through a dedicated BullMQ queue and the private API",
    () => scenario(redisUrl),
    120000,
  );
}
async function scenario(queueUrl?: string) {
  const pg = new PGlite();
  try {
    const root = new URL(
      "../packages/database/prisma/migrations/",
      import.meta.url,
    );
    await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated;");
    for (const entry of (await readdir(root, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()) {
      await pg.exec(
        await readFile(new URL(entry + "/migration.sql", root), "utf8"),
      );
    }
    const org = randomUUID(),
      owner = randomUUID(),
      viewer = randomUUID(),
      foreign = randomUUID(),
      product = randomUUID();
    await pg.exec(`SET ROLE relay_api;
 INSERT INTO organizations(id,name,slug) VALUES ('${org}','A','a'),('${foreign}','B','b');
 INSERT INTO organization_members(id,organization_id,user_id,role) VALUES
 (gen_random_uuid(),'${org}','${owner}','OWNER'),(gen_random_uuid(),'${org}','${viewer}','VIEWER');
 INSERT INTO products(id,organization_id,title,base_currency,create_key,request_hash,updated_at)
 VALUES ('${product}','${org}','Hat','USD',gen_random_uuid(),'hash',now())`);
    const small = randomUUID(),
      large = randomUUID(),
      east = randomUUID(),
      west = randomUUID();
    const stores = [randomUUID(), randomUUID()];
    async function version(listing: string, revision: number) {
      const store = stores[listing === east ? 0 : 1]!;
      const snapshot = {
        id: listing,
        productId: product,
        storeId: store,
        productRevision: 1,
        desiredRevision: revision,
        publicationState: "DRAFT",
        title: listing === east ? "East" : "Hat " + revision,
        description: "",
        currency: "USD",
        variants: [
          {
            id: small,
            label: "S",
            sku: "S",
            price: listing === east ? "10.123456" : "12.000000",
          },
          { id: large, label: "L", sku: "L", price: "15.000000" },
        ],
      };
      const payload = {
        listingId: listing,
        storeId: store,
        productId: product,
        simulation: true,
        revision,
      };
      await pg.exec(`UPDATE product_listings SET desired_revision=${revision} WHERE id='${listing}';
   INSERT INTO listing_versions(organization_id,product_id,listing_id,revision,product_revision,actor_id,snapshot)
   VALUES ('${org}','${product}','${listing}',${revision},1,'${owner}','${JSON.stringify(snapshot)}');
   INSERT INTO outbox_events(id,organization_id,aggregate_id,revision,type,idempotency_key,payload)
   VALUES(gen_random_uuid(),'${org}','${listing}',${revision},'listing.updated',gen_random_uuid()::text,'${JSON.stringify(payload)}')`);
    }
    for (const [i, listing] of [east, west].entries()) {
      const store = stores[i];
      await pg.exec(`INSERT INTO stores(id,organization_id,domain,simulation,shop_gid,name,currency,mode,status,scopes,verified_at)
   VALUES ('${store}','${org}','shop${i}.myshopify.com',true,'gid://shopify/Shop/${i + 1}','Demo','USD','oauth','connected','{write_products}',now());
   INSERT INTO store_credentials(store_id,organization_id,envelope) VALUES ('${store}','${org}','fixture');
   INSERT INTO product_listings(id,organization_id,product_id,store_id) VALUES ('${listing}','${org}','${product}','${store}')`);
      await version(listing, 1);
    }
    const db = adapter(pg);
    if (queueUrl) {
      await throughRedis(db, org, queueUrl);
      return;
    }
    const due = () =>
      pg.exec(
        "UPDATE stores SET sync_after=NULL; UPDATE outbox_events SET available_at=now()",
      );
    const lost = await claim(db);
    expect(lost).toHaveLength(2);
    expect(await claim(db)).toHaveLength(0);
    await due();
    const batch = await claim(db);
    expect(await acknowledge(db, batch)).toBe(2);
    const a = batch.find((t) => t.listingId === east)!,
      b = batch.find((t) => t.listingId === west)!;
    expect(await deliver(db, lost[0]!)).toBe("IGNORED");
    expect(await deliver(db, { ...a, organizationId: foreign })).toBe(
      "IGNORED",
    );
    expect(await deliver(db, { ...a, storeId: b.storeId })).toBe("IGNORED");
    expect(await deliver(db, a)).toBe("SYNCED");
    expect(await deliver(db, a)).toBe("IGNORED");
    expect(await deliver(db, b, "RATE_LIMIT")).toBe("RETRY");
    expect(await claim(db)).toHaveLength(0);
    await due();
    expect(await deliver(db, (await claim(db))[0]!, "TIMEOUT")).toBe("RETRY");
    await due();
    expect(await deliver(db, (await claim(db))[0]!)).toBe("SYNCED");
    const mapped = await pg.query<{
      external_id: string;
      document: { variants: Record<string, { externalId: string }> };
    }>("SELECT external_id,document FROM simulated_products");
    expect(new Set(mapped.rows.map((x) => x.external_id)).size).toBe(2);
    expect(
      new Set(mapped.rows.map((x) => x.document.variants[small]!.externalId))
        .size,
    ).toBe(2);
    expect((await jobs(db, foreign, null)).jobs).toHaveLength(0);
    expect((await jobs(db, org, null)).jobs).toContainEqual(
      expect.objectContaining({
        id: b.eventId,
        result: "MATCHED",
        applied: 1,
        attempts: 3,
      }),
    );
    await expect(
      requestJob(db, org, viewer, a.eventId, true),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      requestJob(db, foreign, owner, a.eventId, true),
    ).rejects.toMatchObject({ status: 404 });
    await requestJob(db, org, owner, a.eventId, true);
    await pg.exec(
      `UPDATE simulated_products SET document=document||'{"title":"drift"}'::jsonb WHERE listing_id='${east}'`,
    );
    expect(await deliver(db, (await claim(db))[0]!)).toBe("DRIFTED");
    await requestJob(db, org, owner, a.eventId, false);
    expect(await deliver(db, (await claim(db))[0]!)).toBe("SYNCED");
    await due();
    await version(west, 2);
    const old = (await claim(db))[0]!;
    await version(west, 3);
    expect(await deliver(db, (await claim(db))[0]!)).toBe("SYNCED");
    expect(await deliver(db, old)).toBe("SUPERSEDED");
    expect(
      (
        await pg.query(
          `SELECT document->>'title' AS title FROM simulated_products WHERE listing_id='${west}'`,
        )
      ).rows,
    ).toEqual([{ title: "Hat 3" }]);
    await due();
    await version(east, 2);
    await pg.exec(
      `UPDATE stores SET status='disconnected' WHERE id='${stores[0]}'`,
    );
    expect(await deliver(db, (await claim(db))[0]!)).toBe("BLOCKED");
    await version(west, 4);
    await pg.exec(
      `UPDATE products SET archived_at=now(); UPDATE product_listings SET enabled=false`,
    );
    expect(await deliver(db, (await claim(db))[0]!)).toBe("ARCHIVED");
    expect(
      (
        await pg.query(
          `SELECT document->>'status' AS status FROM simulated_products WHERE listing_id='${west}'`,
        )
      ).rows,
    ).toEqual([{ status: "ARCHIVED" }]);
  } finally {
    await pg.close();
  }
}
