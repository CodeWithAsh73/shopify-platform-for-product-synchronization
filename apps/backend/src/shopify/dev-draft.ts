import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@relay/database';
import type { ServerConfig } from '@relay/config';
import { recordChange } from '../catalog.js';
import { record } from '../listings.js';
import { DEV_SHOP, devConfig } from './dev-check.js';
import { provider } from './provider.js';
import { fail, vault } from './security.js';

const systemActor = '00000000-0000-4000-8000-000000000001';
const title = 'Catalog Relay Dev Test T-Shirt';
const variants = [
  { label: 'Small', sku: 'CR-DEV-TEE-S', price: '19.00' },
  { label: 'Large', sku: 'CR-DEV-TEE-L', price: '22.00' },
];
const marker = (id: string) => 'catalog-relay-dev-' + id;
const remoteProduct = z.object({
  id: z.string().regex(/^gid:\/\/shopify\/Product\/\d+$/),
  title: z.string(),
  status: z.string(),
  handle: z.string(),
  metafield: z.object({ value: z.string() }).nullable(),
  variants: z.object({ nodes: z.array(z.object({
    id: z.string().regex(/^gid:\/\/shopify\/ProductVariant\/\d+$/),
    sku: z.string().nullable(),
    price: z.string(),
    selectedOptions: z.array(z.object({ name: z.string(), value: z.string() })),
  })) }),
});
type Remote = z.infer<typeof remoteProduct>;
const fields = `id title status handle
  metafield(namespace:"catalog_relay",key:"listing_id") { value }
  variants(first:10) { nodes { id sku price selectedOptions { name value } } }`;

async function graphql(c: ServerConfig, token: string, query: string, variables: unknown): Promise<unknown> {
  const response = await fetch('https://' + DEV_SHOP + '/admin/api/' + c.SHOPIFY_API_VERSION + '/graphql.json', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables }),
  }).catch(() => fail(503, 'REMOTE_UNCONFIRMED', 'Shopify did not confirm the operation. Check the draft before retrying.'));
  if (!response.ok) fail(503, 'REMOTE_UNCONFIRMED', 'Shopify did not confirm the operation. Check the draft before retrying.');
  const result: unknown = await response.json().catch(() => null);
  if (!result || typeof result !== 'object' || 'errors' in result || !('data' in result))
    fail(503, 'REMOTE_UNCONFIRMED', 'Shopify did not confirm the operation. Check the draft before retrying.');
  return result.data;
}

async function lookup(c: ServerConfig, token: string, id: string): Promise<Remote | null> {
  const data = await graphql(c, token,
    `query Find($handle:String!) { productByIdentifier(identifier:{handle:$handle}) { ${fields} } }`,
    { handle: marker(id) });
  const parsed = z.object({ productByIdentifier: remoteProduct.nullable() }).safeParse(data);
  if (!parsed.success) fail(503, 'REMOTE_UNCONFIRMED', 'Unable to verify the Shopify draft.');
  const p = parsed.data.productByIdentifier;
  if (p && (p.metafield?.value !== id || p.handle !== marker(id)))
    fail(409, 'IDENTITY_MISMATCH', 'The Shopify product identity could not be verified.');
  return p;
}

export function verifyDraft(p: Remote, listingId: string) {
  return p.metafield?.value === listingId && p.handle === marker(listingId) &&
    p.title === title && p.status === 'DRAFT' && p.variants.nodes.length === variants.length &&
    variants.every(v => p.variants.nodes.some(n => n.sku === v.sku &&
      Number(n.price) === Number(v.price) &&
      n.selectedOptions.some(o => o.name === 'Size' && o.value === v.label)));
}

export function createDevDraft(db: PrismaClient, config: ServerConfig): RequestHandler {
  return async (req, res) => {
    const supplied = Buffer.from(req.get('Authorization') ?? '');
    const expected = Buffer.from('Bearer ' + config.SHOPIFY_REFRESH_SECRET);
    if (!config.SHOPIFY_REFRESH_SECRET || supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      fail(401, 'UNAUTHENTICATED', 'Private authorization required.');
    const org = config.SHOPIFY_DEV_ORG_ID;
    const c = devConfig(config);
    if (!org || !config.DATABASE_URL || !c.SHOPIFY_CLIENT_ID || !c.SHOPIFY_CLIENT_SECRET)
      fail(503, 'OAUTH_CONFIG', 'The development draft is not configured.');
    const owner = await db.organizationMember.findFirst({ where: { organizationId: org, role: 'OWNER' } });
    if (!owner) fail(403, 'WORKSPACE_UNAVAILABLE', 'The configured workspace has no owner.');
    const adapter = provider(c);
    const grant = await adapter.grant(DEV_SHOP, 'client');
    const shop = await adapter.inspect(DEV_SHOP, grant.token);
    const key = 'shopify-dev-draft:' + org + ':' + DEV_SHOP;
    const existing = await db.outboxEvent.findUnique({ where: { idempotencyKey: key } });
    let listingId: string;
    let fresh = false;
    if (existing) {
      if (existing.organizationId !== org) fail(409, 'IDENTITY_MISMATCH', 'Draft identity mismatch.');
      listingId = existing.aggregateId;
    } else {
      listingId = randomUUID();
      const id = listingId;
      try {
        await db.$transaction(async tx => {
          if (!(await tx.organizationMember.findFirst({ where: { organizationId: org, role: 'OWNER' } })))
            fail(403, 'WORKSPACE_UNAVAILABLE', 'The configured workspace has no owner.');
          const workspace = await tx.organization.findUniqueOrThrow({ where: { id: org } });
          if (workspace.baseCurrency !== shop.currency)
            fail(409, 'CURRENCY_MISMATCH', 'Workspace and store currencies must match for this draft.');
          // The unique intent fences concurrent requests before any Shopify write.
          await tx.outboxEvent.create({ data: {
            organizationId: org, aggregateId: id, revision: 1, type: 'shopify.dev.intent',
            idempotencyKey: key, state: 'RECORDED', payload: { domain: DEV_SHOP },
          } });
          let store = await tx.store.findUnique({
            where: { organizationId_domain_simulation: { organizationId: org, domain: DEV_SHOP, simulation: false } },
          });
          if (store && store.shopGid !== shop.shopGid)
            fail(409, 'SHOP_MISMATCH', 'The saved store identity differs.');
          if (!store) {
            const storeId = randomUUID();
            store = await tx.store.create({ data: {
              id: storeId, organizationId: org, domain: DEV_SHOP, simulation: false,
              shopGid: shop.shopGid, name: shop.name, currency: shop.currency, scopes: shop.scopes,
              mode: 'client', status: 'connected', verifiedAt: new Date(),
            } });
            const envelope = vault(c).seal(JSON.stringify({ token: grant.token, refresh: null }),
              [org, storeId, 'client', false].join(':'));
            await tx.storeCredential.create({ data: {
              organizationId: org, storeId, envelope, expiresAt: grant.expiresAt, keyVersion: 1,
            } });
          } else if (store.status !== 'connected')
            fail(409, 'STORE_OFFLINE', 'The saved store is disconnected.');
          const product = await tx.product.create({ data: {
            organizationId: org, title, description: 'Development store integration test. Keep as draft.',
            baseCurrency: shop.currency, createKey: randomUUID(), requestHash: key,
            variants: { create: variants.map((v, i) => ({ ...v, position: i + 1 })) },
          }, include: { variants: true } });
          await recordChange(tx, product, systemActor, 'product.created');
          await tx.productListing.create({ data: { id, organizationId: org, productId: product.id, storeId: store.id } });
          const listing = await tx.productListing.findFirstOrThrow({ where: { organizationId: org, id },
            include: { prices: true, store: { select: { domain: true, currency: true, status: true, simulation: true } } } });
          await record(tx, product, [listing], systemActor, 'listing.assigned');
        }, { timeout: 20000 });
        fresh = true;
      } catch (error) {
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 'P2002')) throw error;
        const winner = await db.outboxEvent.findUnique({ where: { idempotencyKey: key } });
        if (!winner || winner.organizationId !== org) throw error;
        listingId = winner.aggregateId;
      }
    }
    const completedKey = key + ':verified';
    const completed = await db.outboxEvent.findUnique({ where: { idempotencyKey: completedKey } });
    if (completed) {
      res.set('Cache-Control', 'no-store').json({ verified: true, listingId, result: completed.payload });
      return;
    }
    let product = await lookup(c, grant.token, listingId);
    if (!product && fresh) {
      const data = await graphql(c, grant.token,
        'mutation Create($input:ProductSetInput!) { productSet(input:$input,synchronous:true) { product { id } userErrors { field message } } }',
        { input: {
          title, descriptionHtml: 'Development store integration test. Keep as draft.',
          handle: marker(listingId), status: 'DRAFT',
          metafields: [{ namespace: 'catalog_relay', key: 'listing_id', type: 'single_line_text_field', value: listingId }],
          productOptions: [{ name: 'Size', position: 1, values: variants.map(v => ({ name: v.label })) }],
          variants: variants.map(v => ({ optionValues: [{ optionName: 'Size', name: v.label }], price: v.price, sku: v.sku })),
        } });
      const parsed = z.object({ productSet: z.object({
        product: z.object({ id: z.string() }).nullable(), userErrors: z.array(z.unknown()),
      }) }).safeParse(data);
      if (!parsed.success || !parsed.data.productSet.product || parsed.data.productSet.userErrors.length)
        fail(503, 'REMOTE_UNCONFIRMED', 'Shopify did not confirm the draft. Review the recorded intent before retrying.');
      product = await lookup(c, grant.token, listingId);
    }
    if (!product || !verifyDraft(product, listingId))
      fail(409, 'REVIEW_REQUIRED', 'The draft needs review. No additional product will be created automatically.');
    const result = { productId: product.id, handle: product.handle,
      variantIds: product.variants.nodes.map(v => v.id), status: product.status };
    try {
      await db.$transaction(async tx => {
        await tx.outboxEvent.create({ data: {
          organizationId: org, aggregateId: listingId, revision: 1, type: 'shopify.dev.verified',
          idempotencyKey: completedKey, state: 'RECORDED', payload: result,
        } });
        await tx.productListing.updateMany({ where: { organizationId: org, id: listingId, desiredRevision: 1 },
          data: { appliedRevision: 1, verifiedSyncAt: new Date() } });
        await tx.auditLog.create({ data: { organizationId: org, actorId: systemActor, action: 'shopify.dev.verified.' + listingId } });
      });
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'P2002')) throw error;
    }
    res.set('Cache-Control', 'no-store').json({ verified: true, listingId, result });
  };
}
