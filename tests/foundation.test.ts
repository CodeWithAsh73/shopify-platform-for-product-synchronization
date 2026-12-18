import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import type { PrismaClient } from '../packages/database/src/index.js';
import { readServerConfig } from '../packages/config/src/index.js';
import { createApp } from '../apps/backend/src/application.js';
import type { RequestHandler } from 'express';

const servers: Server[] = [];
async function listen(handler: Parameters<typeof createServer>[0]) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  return 'http://127.0.0.1:' + address.port;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))));
});
const fakeDb = {} as PrismaClient;

describe('foundation', () => {
  it('rejects unsafe live-write configuration', () => {
    expect(() => readServerConfig({ LIVE_SHOPIFY_WRITES: 'true', SHOPIFY_TRANSPORT: 'mock' })).toThrow();
    expect(readServerConfig({}).LIVE_SHOPIFY_WRITES).toBe('false');
  });
  it('exposes liveness and reports missing dependencies', async () => {
    const url = await listen(createApp(readServerConfig({ LOG_LEVEL: 'silent' }), fakeDb));
    expect((await fetch(url + '/health/live')).status).toBe(200);
    const ready = await fetch(url + '/health/ready');
    expect(ready.status).toBe(503);
    expect(await ready.json()).toMatchObject({ checks: { database: 'unconfigured', redis: 'unconfigured' } });
    expect((await fetch(url + '/api/v1/organizations')).status).toBe(503);
  });
  it('verifies JWT signatures, issuer, audience and expiration', async () => {
    const { privateKey, publicKey } = await generateKeyPair('ES256');
    const jwk = { ...await exportJWK(publicKey), kid: 'test-key', alg: 'ES256', use: 'sig' };
    const issuerHost = await listen((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ keys: [jwk] })); });
    const config = readServerConfig({ SUPABASE_URL: issuerHost, LOG_LEVEL: 'silent', DATABASE_URL: 'configured' });
    const db = { organizationMember: { findMany: async () => [] } } as unknown as PrismaClient;
    const url = await listen(createApp(config, db));
    const sign = (aud: string, expires: number) => new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: 'test-key' }).setIssuer(issuerHost + '/auth/v1')
      .setAudience(aud).setSubject('11111111-1111-4111-8111-111111111111').setExpirationTime(expires).sign(privateKey);
    const request = (token: string) => fetch(url + '/api/v1/organizations', { headers: { Authorization: 'Bearer ' + token } });
    const now = Math.floor(Date.now() / 1000);
    expect((await request(await sign('authenticated', now + 60))).status).toBe(200);
    expect((await request(await sign('other', now + 60))).status).toBe(401);
    expect((await request(await sign('authenticated', now - 60))).status).toBe(401);
    expect((await request('invalid')).status).toBe(401);
  });
  it('scopes workspace lookups to the authenticated user', async () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    const orgId = '22222222-2222-4222-8222-222222222222';
    let lookup: unknown;
    const db = { organizationMember: { findUnique: async (args: unknown) => { lookup = args; return null; } } } as unknown as PrismaClient;
    const authenticate: RequestHandler = (req, _res, next) => { req.identity = { userId }; next(); };
    const url = await listen(createApp(readServerConfig({ DATABASE_URL: 'configured', LOG_LEVEL: 'silent' }), db, authenticate));
    expect((await fetch(url + '/api/v1/organizations/' + orgId)).status).toBe(404);
    expect(lookup).toEqual({ where: { organizationId_userId: { organizationId: orgId, userId } } });
    expect((await fetch(url + '/api/v1/organizations/not-a-uuid')).status).toBe(404);
  });
});

