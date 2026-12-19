import { it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../packages/database/src/index.js';
import { readServerConfig } from '../packages/config/src/index.js';
import { hash, nonce, shopDomain, start, vault, verifyCallback } from '../apps/backend/src/shopify/security.js';
import { provider } from '../apps/backend/src/shopify/provider.js';
import { authorize, connections } from '../apps/backend/src/shopify/connections.js';
import { devConfig, DEV_SHOP, devCheck } from '../apps/backend/src/shopify/dev-check.js';
import { verifyDraft, createDevDraft } from '../apps/backend/src/shopify/dev-draft.js';

it('verifies only the expected development draft and rejects unauthenticated writes', async () => {
  const id = randomUUID();
  const draft = {
    id: 'gid://shopify/Product/1', title: 'Catalog Relay Dev Test T-Shirt', status: 'DRAFT',
    handle: 'catalog-relay-dev-' + id, metafield: { value: id },
    variants: { nodes: [
      { id: 'gid://shopify/ProductVariant/1', sku: 'CR-DEV-TEE-S', price: '19.00', selectedOptions: [{ name: 'Size', value: 'Small' }] },
      { id: 'gid://shopify/ProductVariant/2', sku: 'CR-DEV-TEE-L', price: '22.00', selectedOptions: [{ name: 'Size', value: 'Large' }] },
    ] },
  };
  expect(verifyDraft(draft, id)).toBe(true);
  expect(verifyDraft({ ...draft, status: 'ACTIVE' }, id)).toBe(false);
  expect(verifyDraft(draft, randomUUID())).toBe(false);
  const handler = createDevDraft({} as PrismaClient, c) as (req: unknown, res: unknown) => Promise<void>;
  await expect(handler({ get: () => '' }, {})).rejects.toMatchObject({ status: 401 });
});

it('isolates the named development app configuration from simulated transport', async () => {
  const config = readServerConfig({ SHOPIFY_DEV_CLIENT_KEY: 'test-key', SHOPIFY_DEV_CLIENT_SECRECT: 'test-secret' });
  const live = devConfig(config);
  expect(config.SHOPIFY_TRANSPORT).toBe('mock');
  expect(live).toMatchObject({
    SHOPIFY_TRANSPORT: 'live',
    SHOPIFY_OWNED_DOMAIN: DEV_SHOP,
    SHOPIFY_CLIENT_ID: 'test-key',
    SHOPIFY_CLIENT_SECRET: 'test-secret',
  });
  const handler = devCheck(config) as (req: unknown, res: unknown) => Promise<void>;
  await expect(handler({ get: () => '' }, {})).rejects.toMatchObject({ status: 401 });
});

const c = readServerConfig({ SHOPIFY_CREDENTIAL_KEY: nonce(), NODE_ENV: 'test' });
const shop = 'example-store.myshopify.com';
const actor = { userId: randomUUID(), organizationId: randomUUID() };
it('accepts only single-label canonical shops and checks token permissions without a network', async () => {
  expect(shopDomain(' EXAMPLE-Store.myshopify.com ')).toBe(shop);
  for (const invalid of [
    'https://' + shop,
    shop + '/',
    shop + ':80',
    'x.' + shop,
    shop + '.example.org',
    '-a.myshopify.com',
    'ü.myshopify.com',
    shop + '@127.0.0.1',
  ])
    expect(() => shopDomain(invalid)).toThrow();
  const p = provider(c);
  await expect(p.inspect(shop, 'sim-limited')).rejects.toMatchObject({ code: 'SCOPE_MISSING' });
  await expect(p.inspect(shop, 'sim-mismatch')).rejects.toMatchObject({ code: 'SHOP_MISMATCH' });
  await expect(p.inspect(shop, 'sim-rejected')).rejects.toMatchObject({ code: 'AUTH_REJECTED' });
  expect((await p.inspect(shop, 'sim-valid')).scopes).toContain('write_products');
});
it('uses fresh nonces, authenticates ciphertext and binds each grant to its owner and mode', () => {
  const v = vault(c),
    value = nonce(),
    a = v.seal(value, 'tenant:store:oauth');
  expect(v.open(a, 'tenant:store:oauth')).toEqual(value);
  expect(a).not.toContain(value);
  expect(a).not.toEqual(v.seal(value, 'tenant:store:oauth'));
  for (const binding of ['other:store:oauth', 'tenant:other:oauth', 'tenant:store:manual'])
    expect(() => v.open(a, binding)).toThrow();
  expect(() => v.open('A' + a.slice(2), 'tenant:store:oauth')).toThrow();
});
it('validates callback signature, duplicate parameters, host and freshness', () => {
  const state = nonce(),
    q = start(c, shop, state).simulated!;
  expect(verifyCallback(c, q)).toMatchObject({ state, domain: shop });
  for (const input of [
    q.replace(shop, 'wrong.myshopify.com'),
    q + '&code=two',
    q.replace('hmac=', 'hmac=a'),
    q.replace(state, nonce()),
  ])
    expect(() => verifyCallback(c, input)).toThrow();
  vi.useFakeTimers();
  try {
    vi.advanceTimersByTime(310000);
    expect(() => verifyCallback(c, q)).toThrow();
  } finally {
    vi.useRealTimers();
  }
});
it('consumes an attempt before exchange, including when exchange fails', async () => {
  const state = nonce(),
    stateHash = hash(state);
  let consumed = false;
  const db = {
    storeOAuthAttempt: {
      findFirst: async () => ({
        ...actor,
        stateHash,
        domain: shop,
        expectedRevision: 0,
        sealedCode: vault(c).seal(nonce(), [actor.organizationId, actor.userId, 'code', stateHash].join(':')),
      }),
      updateMany: async ({ where }: { where: Record<string, unknown> }) => {
        expect(where).toMatchObject({ ...actor, consumed: false, stateHash, expiresAt: { gt: expect.any(Date) } });
        if (consumed) return { count: 0 };
        consumed = true;
        return { count: 1 };
      },
    },
    store: {
      findUnique: async () => {
        throw Error('exchange interrupted');
      },
    },
  } as unknown as PrismaClient;
  const s = connections(db, c);
  await expect(s.finish(actor, state)).rejects.toThrow('exchange interrupted');
  await expect(s.finish(actor, state)).rejects.toMatchObject({ code: 'INVALID_CALLBACK' });
});
it('restricts management to owners and admins in the selected workspace', async () => {
  for (const role of [null, 'MANAGER', 'VIEWER', 'ADMIN', 'OWNER']) {
    const db = {
      organizationMember: { findUnique: async () => (role ? { role } : null) },
    } as unknown as PrismaClient;
    if (!role || role === 'MANAGER' || role === 'VIEWER')
      await expect(authorize(db, actor)).rejects.toMatchObject({ status: role ? 403 : 404 });
    else await expect(authorize(db, actor)).resolves.toBeUndefined();
  }
});
it('fences concurrent refresh attempts, rotates an expiring grant and rejects expired refresh', async () => {
  const id = randomUUID(),
    store = {
      ...actor,
      id,
      mode: 'oauth',
      domain: shop,
      status: 'connected',
      simulation: true,
      shopGid: (await provider(c).inspect(shop, 'sim-valid')).shopGid,
    };
  const v = vault(c),
    binding = [actor.organizationId, id, 'oauth', true].join(':');
  const original = v.seal(JSON.stringify({ token: 'sim-old', refresh: nonce() }), binding);
  const credential = {
    revision: 1,
    keyVersion: 1,
    envelope: original,
    expiresAt: new Date(0),
    refreshUntil: new Date(Date.now() + 60000),
  };
  let version = 1,
    rotation = '',
    status = '';
  const db = {
    store: {
      findFirst: async () => store,
      updateMany: async ({ data }: { data: { status: string } }) => {
        status = data.status;
        return { count: 1 };
      },
    },
    organizationMember: { findUnique: async () => ({ role: 'OWNER' }) },
    auditLog: { create: async () => ({}) },
    storeCredential: {
      findFirst: async () => credential,
      updateMany: async ({
        where,
        data,
      }: {
        where: { revision: number };
        data: { revision?: object; envelope?: string };
      }) => {
        if (where.revision !== version) return { count: 0 };
        if (data.revision) version++;
        if (data.envelope) rotation = data.envelope;
        return { count: 1 };
      },
    },
    $transaction: async (run: (client: unknown) => Promise<void>) => run(db),
  } as unknown as PrismaClient;
  const s = connections(db, c);
  const results = await Promise.allSettled([s.change(actor, id, 1, false), s.change(actor, id, 1, false)]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'STORE_CHANGED' } });
  expect(JSON.parse(v.open(rotation, binding)).token).not.toEqual('sim-old');
  credential.revision = version;
  credential.refreshUntil = new Date(0);
  await expect(s.change(actor, id, 1, false)).rejects.toMatchObject({ code: 'EXPIRED' });
  expect(status).toEqual('reconnect');
});
