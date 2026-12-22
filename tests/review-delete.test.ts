import { expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import type { Request, Response, NextFunction } from 'express';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../packages/database/src/index.js';
import { regionalRoutes } from '../apps/backend/src/regional/routes.js';
import type { CatalogError } from '../apps/backend/src/catalog-error.js';

const express = createRequire(new URL('../apps/backend/package.json', import.meta.url))('express') as typeof import('express');

it('only lets owners and admins delete reviewed suggestions in their workspace and records the deletion', async () => {
  const org = randomUUID(), candidate = randomUUID(), user = randomUUID();
  let role = 'OWNER', state: string | null = 'REJECTED';
  const create = vi.fn(async () => ({}));
  const query = vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
    void sql; void values;
    return state ? [{ state }] : [];
  });
  const tx = { $queryRaw: query, auditLog: { findFirst: async () => null, create } };
  const db = { organizationMember: { findUnique: async () => ({ organizationId: org, role }) },
    $transaction: async (fn: (client: typeof tx) => Promise<void>) => fn(tx) } as unknown as PrismaClient;
  const app = express();
  app.use((req, _res, next) => { req.identity = { userId: user }; next(); });
  app.use('/organizations/:id/regional', regionalRoutes(db, false, true));
  app.use((err: CatalogError, _req: Request, res: Response, next: NextFunction) => {
    void next;
    res.status(err.status ?? 500).json({ code: err.code });
  });
  const server = app.listen(0);
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('No test port');
    const url = 'http://127.0.0.1:' + address.port + '/organizations/' + org + '/regional/candidates/' + candidate;
    const remove = () => fetch(url, { method: 'DELETE' });
    role = 'EDITOR';
    expect((await remove()).status).toBe(403);
    role = 'OWNER'; state = 'PENDING';
    expect((await remove()).status).toBe(409);
    state = null;
    expect((await remove()).status).toBe(404);
    state = 'REJECTED';
    expect((await remove()).status).toBe(200);
    role = 'ADMIN'; state = 'APPROVED';
    expect((await remove()).status).toBe(200);
    expect(create).toHaveBeenCalledWith({ data: { organizationId: org, actorId: user, action: 'localization.delete.' + candidate } });
    expect(query.mock.calls.at(-1)?.[1]).toBe(org);
  } finally { server.close(); }
});
