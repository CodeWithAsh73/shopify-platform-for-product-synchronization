import { it, expect } from 'vitest';
import { createServer } from 'node:http';
import type { RequestHandler } from 'express';
import type { PrismaClient } from '../packages/database/src/index.js';
import { readServerConfig } from '../packages/config/src/index.js';
import { createApp } from '../apps/backend/src/application.js';

it('denies catalog writes to viewers and isolates organization lookups', async () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const orgId = '22222222-2222-4222-8222-222222222222';
  let role = 'VIEWER';
  const lookups: unknown[] = [];
  const db = { organizationMember: { findUnique: async (args: { where: { organizationId_userId: { organizationId: string } } }) => {
    lookups.push(args);
    return args.where.organizationId_userId.organizationId === orgId ? { role } : null;
  } } } as unknown as PrismaClient;
  const authenticate: RequestHandler = (req, _res, next) => { req.identity = { userId }; next(); };
  const server = createServer(createApp(readServerConfig({ DATABASE_URL: 'configured', LOG_LEVEL: 'silent' }), db, authenticate));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  const base = 'http://127.0.0.1:' + address.port + '/api/v1/organizations/';
  try {
    const url = base + orgId + '/products';
    expect((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(403);
    role = 'MANAGER';
    expect((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(422);
    expect((await fetch(base + '33333333-3333-4333-8333-333333333333/products')).status).toBe(404);
    expect(lookups[0]).toEqual({ where: { organizationId_userId: { organizationId: orgId, userId } } });
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

it('records catalog revisions and outbox events together and rejects stale edits', async () => {
  const orgId = '22222222-2222-4222-8222-222222222222';
  const productId = '66666666-6666-4666-8666-666666666666';
  const userId = '11111111-1111-4111-8111-111111111111';
  const key = '77777777-7777-4777-8777-777777777777';
  type Stored = {
    id: string; organizationId: string; title: string; description: string; baseCurrency: string;
    revision: number; archivedAt: Date | null; requestHash: string;
    variants: { id: string; label: string; sku: string; price: { toFixed: () => string } }[];
  };
  let stored: Stored | null = null;
  const versions: unknown[] = [];
  const events: unknown[] = [];
  const audits: unknown[] = [];
  const product = {
    findUnique: async () => stored,
    create: async ({ data }: { data: { title: string; description: string; baseCurrency: string; requestHash: string; variants: { create: { label: string; sku: string; price: string }[] } } }) => {
      stored = {
        id: productId, organizationId: orgId, title: data.title, description: data.description,
        baseCurrency: data.baseCurrency, revision: 1, archivedAt: null, requestHash: data.requestHash,
        variants: data.variants.create.map((v, i) => ({ ...v, id: String(i), price: { toFixed: () => Number(v.price).toFixed(6) } })),
      };
      return stored;
    },
    updateMany: async ({ where, data }: { where: { revision: number }; data: { title: string; description: string } }) => {
      if (!stored || stored.revision !== where.revision) return { count: 0 };
      stored = { ...stored, ...data, revision: stored.revision + 1 };
      return { count: 1 };
    },
    findFirst: async () => stored,
    findFirstOrThrow: async () => stored,
  };
  const tx = {
    product,
    productListing: { updateMany: async () => ({count:0}) },
    organization: { findUniqueOrThrow: async () => ({ baseCurrency: 'USD' }) },
    productVersion: { create: async ({ data }: { data: unknown }) => { versions.push(data); } },
    outboxEvent: { create: async ({ data }: { data: unknown }) => { events.push(data); } },
    auditLog: { create: async ({ data }: { data: unknown }) => { audits.push(data); } },
  };
  const db = {
    product, organizationMember: { findUnique: async () => ({ role: 'MANAGER' }) },
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaClient;
  const authenticate: RequestHandler = (req, _res, next) => { req.identity = { userId }; next(); };
  const server = createServer(createApp(readServerConfig({ DATABASE_URL: 'configured', LOG_LEVEL: 'silent' }), db, authenticate));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  const base = 'http://127.0.0.1:' + address.port + '/api/v1/organizations/' + orgId + '/products';
  const body = { title: 'Cotton tee', description: 'Cotton', variants: [{ label: 'S', sku: 'TEE-S', price: '30.00' }] };
  const post = () => fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body) });
  const edit = () => fetch(base + '/' + productId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Updated tee', description: 'Cotton', expectedRevision: 1 }) });
  try {
    expect((await post()).status).toBe(201);
    expect((await post()).status).toBe(200);
    expect((await edit()).status).toBe(200);
    expect((await edit()).status).toBe(409);
    expect(versions).toHaveLength(2);
    expect(events).toHaveLength(2);
    expect(audits).toHaveLength(2);
    expect(events[1]).toMatchObject({ revision: 2, type: 'product.updated' });
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

