import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { expect, it, vi } from 'vitest';
import { readServerConfig } from '../packages/config/src/index.js';
import type { PrismaClient } from '../packages/database/src/index.js';
import { nonce } from '../apps/backend/src/shopify/security.js';
import { provider } from '../apps/backend/src/shopify/provider.js';
import { connections } from '../apps/backend/src/shopify/connections.js';
import { createApp } from '../apps/backend/src/application.js';

const shop = 'sample.myshopify.com';
const testConfig = readServerConfig({
  NODE_ENV: 'test',
  DATABASE_URL: 'test',
  SHOPIFY_CREDENTIAL_KEY: nonce(),
  SHOPIFY_REFRESH_SECRET: nonce(),
  LOG_LEVEL: 'silent',
});
it('keeps eligible legacy grants separate from expiring grants without calling Shopify', async () => {
  const p = provider(testConfig);
  const legacy = await p.grant(shop, 'legacy', 'example');
  expect(legacy).toMatchObject({ expiresAt: null, refreshUntil: null, refresh: null });
  const grant = await p.grant(shop, 'oauth', 'example');
  expect(grant.expiresAt).toBeInstanceOf(Date);
  expect(grant.refresh).toBeTruthy();
  const renewed = await p.grant(shop, 'refresh', grant.refresh!);
  expect(renewed.refresh).not.toEqual(grant.refresh);
  expect(renewed.token).not.toEqual(grant.token);
  expect(renewed.expiresAt!.getTime()).toBeGreaterThan(grant.expiresAt!.getTime());
  const client = await p.grant(shop, 'client');
  expect(client.refresh).toBeNull();
  expect(client.expiresAt).toBeInstanceOf(Date);
});
it('does not silently accept non-expiring or incomplete responses during refresh', async () => {
  const adapter = provider({
    ...testConfig,
    SHOPIFY_CLIENT_ID: nonce(),
    SHOPIFY_CLIENT_SECRET: nonce(),
    SHOPIFY_TRANSPORT: 'live',
  });
  const fake = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(async () =>
    Response.json({ access_token: nonce() }),
  );
  vi.stubGlobal('fetch', fake);
  try {
    await expect(adapter.grant(shop, 'oauth', 'example')).rejects.toMatchObject({ code: 'AUTH_REJECTED' });
    expect(new URLSearchParams(String(fake.mock.calls[0]?.[1].body)).get('expiring')).toBe('1');
    const legacy = await adapter.grant(shop, 'legacy', 'example');
    expect(legacy.expiresAt).toBeNull();
    expect(new URLSearchParams(String(fake.mock.calls[1]?.[1].body)).has('expiring')).toBe(false);
    await expect(adapter.grant(shop, 'refresh', nonce())).rejects.toMatchObject({ code: 'AUTH_REJECTED' });
    expect(new URLSearchParams(String(fake.mock.calls[2]?.[1].body)).get('grant_type')).toBe('refresh_token');
    fake.mockImplementationOnce(async () =>
      Response.json({
        access_token: nonce(),
        expires_in: 3600,
        refresh_token: nonce(),
        refresh_token_expires_in: 7200,
      }),
    );
    const result = await adapter.grant(shop, 'refresh', nonce());
    expect(result.refreshUntil!.getTime()).toBeGreaterThan(result.expiresAt!.getTime());
  } finally {
    vi.unstubAllGlobals();
  }
});
it('denies unapproved legacy connections before authorization starts', async () => {
  const c = {
    ...testConfig,
    SHOPIFY_TRANSPORT: 'live' as const,
    SHOPIFY_CLIENT_ID: nonce(),
    SHOPIFY_CLIENT_SECRET: nonce(),
    SHOPIFY_CALLBACK_URL: 'https://api.example.com/api/v1/shopify/oauth/callback',
  };
  const svc = connections({} as PrismaClient, c);
  await expect(
    svc.begin({ userId: randomUUID(), organizationId: randomUUID() }, shop, 0, true),
  ).rejects.toMatchObject({ status: 403 });
});
it('requires the private worker key and selects only renewable credentials with a deadline', async () => {
  const findMany = vi.fn(async () => []);
  const db = { storeCredential: { findMany } } as unknown as PrismaClient;
  const server = createServer(createApp(testConfig, db));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('no port');
    const send = (secret: string) =>
      fetch('http://127.0.0.1:' + address.port + '/api/v1/internal/shopify/refresh', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + secret },
      });
    expect((await send(nonce())).status).toBe(401);
    expect(findMany).not.toHaveBeenCalled();
    expect(await (await send(testConfig.SHOPIFY_REFRESH_SECRET!)).json()).toEqual({ checked: 0, failed: 0 });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          expiresAt: { lte: expect.any(Date) },
          store: { status: 'connected', simulation: true, mode: { in: ['oauth', 'client'] } },
        }),
      }),
    );
  } finally {
    server.close();
  }
});
