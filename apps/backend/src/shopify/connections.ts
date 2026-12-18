import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@relay/database';
import type { ServerConfig } from '@relay/config';
import { CatalogError } from '../catalog.js';
import { manual, provider, type Grant } from './provider.js';
import { fail, vault, hash, nonce, verifyCallback, start, invalidCallback, shopDomain } from './security.js';

type Actor = { organizationId: string; userId: string };
const refreshWindow = 5 * 60_000;
const workerId = '00000000-0000-4000-8000-000000000001';
type Conn = Prisma.StoreGetPayload<object>;
function conflict(): never {
  fail(409, 'STORE_CHANGED', 'This store is unavailable or has changed. Refresh and try again.');
}
export async function authorize(db: Prisma.TransactionClient, a: Actor, write = true) {
  const member = await db.organizationMember.findUnique({ where: { organizationId_userId: a } });
  if (!member) fail(404, 'NOT_FOUND', 'Workspace not found.');
  if (write && !['OWNER', 'ADMIN'].includes(member.role))
    fail(403, 'FORBIDDEN', 'Only owners and admins can manage stores.');
}
const binding = (s: Pick<Conn, 'organizationId' | 'id' | 'mode' | 'simulation'>) =>
  [s.organizationId, s.id, s.mode, s.simulation].join(':');
const codeBinding = (id: string, a: Actor) => [a.organizationId, a.userId, 'code', id].join(':');
const audit = (tx: Prisma.TransactionClient, a: Actor, id: string, action: string) =>
  tx.auditLog.create({
    data: { organizationId: a.organizationId, actorId: a.userId, action: 'store.' + action + '.' + id },
  });

export function connections(db: PrismaClient, c: ServerConfig) {
  const adapter = provider(c),
    simulation = adapter.mock;
  async function list(a: Actor) {
    const rows = await db.store.findMany({
      where: { organizationId: a.organizationId, simulation },
      orderBy: { domain: 'asc' },
      select: {
        id: true,
        domain: true,
        name: true,
        currency: true,
        mode: true,
        status: true,
        verifiedAt: true,
        revision: true,
        scopes: true,
        credentials: { select: { expiresAt: true, refreshUntil: true } },
      },
    });
    const stores = rows.map(({ credentials, ...store }) => {
      const { expiresAt, refreshUntil } = credentials[0] ?? {};
      const expired = refreshUntil && refreshUntil.getTime() <= Date.now();
      return { ...store, expiresAt, status: expired && store.status === 'connected' ? 'reconnect' : store.status };
    });
    return {
      simulation,
      configured: !!c.SHOPIFY_CREDENTIAL_KEY,
      legacyAvailable: simulation || !!(c.SHOPIFY_LEGACY_ORG === a.organizationId && c.SHOPIFY_LEGACY_DOMAIN),
      stores,
    };
  }
  async function current(a: Actor, domain: string, expected: number) {
    const old = await db.store.findUnique({
      where: { organizationId_domain_simulation: { organizationId: a.organizationId, domain, simulation } },
    });
    if ((old?.revision ?? 0) !== expected) conflict();
    return old;
  }
  function requireLegacy(a: Actor, domain: string) {
    if (!simulation && (a.organizationId !== c.SHOPIFY_LEGACY_ORG || domain !== c.SHOPIFY_LEGACY_DOMAIN))
      fail(403, 'LEGACY_UNAVAILABLE', 'Use expiring OAuth for this store.');
  }
  async function begin(a: Actor, input: string, expected: number, legacy = false) {
    vault(c);
    const domain = shopDomain(input),
      // The first nibble selects the grant. The full state is signed and hashed for one-time use.
      state = (legacy ? '1' : '0') + nonce().slice(1),
      result = start(c, domain, state);
    if (legacy) requireLegacy(a, domain);
    await current(a, domain, expected);
    const active = await db.storeOAuthAttempt.count({
      where: { ...a, simulation, expiresAt: { gt: new Date() } },
    });
    if (active >= 20) fail(429, 'OAUTH_LIMIT', 'Too many authorization attempts. Try again in ten minutes.');
    await db.storeOAuthAttempt.create({
      data: {
        ...a,
        domain,
        expectedRevision: expected,
        stateHash: hash(state),
        simulation,
        expiresAt: new Date(Date.now() + 600000),
      },
    });
    if (result.simulated) await callback(result.simulated);
    return { state, url: result.url };
  }
  async function callback(query: string) {
    const { domain, state, code } = verifyCallback(c, query),
      stateHash = hash(state);
    const attempt = await db.storeOAuthAttempt.findUnique({ where: { stateHash } });
    if (!attempt || attempt.domain !== domain || attempt.simulation !== simulation) invalidCallback();
    const sealedCode = vault(c).seal(code, codeBinding(stateHash, attempt));
    const claimed = await db.storeOAuthAttempt.updateMany({
      where: { stateHash, consumed: false, expiresAt: { gt: new Date() }, sealedCode: null },
      data: { sealedCode },
    });
    if (!claimed.count) invalidCallback();
    return state;
  }
  async function finish(a: Actor, state: string) {
    const stateHash = hash(state);
    const attempt = await db.storeOAuthAttempt.findFirst({ where: { stateHash, ...a, simulation } });
    if (!attempt?.sealedCode) invalidCallback();
    const claimed = await db.storeOAuthAttempt.updateMany({
      where: { ...a, stateHash, consumed: false, expiresAt: { gt: new Date() } },
      data: { consumed: true, sealedCode: null },
    });
    if (!claimed.count) invalidCallback();
    const code = vault(c).open(attempt.sealedCode, codeBinding(stateHash, a));
    return connect(a, attempt.domain, attempt.expectedRevision, 'oauth', code, state.startsWith('1'));
  }
  function sealed(store: Pick<Conn, 'organizationId' | 'id' | 'mode' | 'simulation'>, g: Grant) {
    const envelope = vault(c).seal(JSON.stringify({ token: g.token, refresh: g.refresh }), binding(store));
    return { envelope, expiresAt: g.expiresAt, refreshUntil: g.refreshUntil, leaseUntil: null, keyVersion: 1 };
  }
  async function connect(
    a: Actor,
    input: string,
    expected: number,
    mode: 'manual' | 'client' | 'oauth',
    value: string,
    legacy = false,
  ) {
    const { organizationId } = a,
      domain = shopDomain(input);
    vault(c);
    const old = await current(a, domain, expected);
    if (mode === 'client' && !simulation && a.organizationId !== c.SHOPIFY_OWNED_ORG)
      fail(403, 'APP_RESTRICTED', 'This connection is unavailable.');
    if (legacy || mode === 'manual') requireLegacy(a, domain);
    const grant = mode === 'manual' ? manual(value) : await adapter.grant(domain, legacy ? 'legacy' : mode, value);
    const { shopGid, ...info } = await adapter.inspect(domain, grant.token);
    if (old && old.shopGid !== shopGid) conflict();
    const id = old?.id ?? randomUUID();
    const data = { ...info, mode, verifiedAt: new Date(), status: 'connected' };
    const secret = sealed({ id, mode, organizationId, simulation }, grant);
    try {
      await db.$transaction(async (tx) => {
        await authorize(tx, a);
        if (old) {
          const changed = await tx.store.updateMany({
            where: { organizationId, id, revision: expected },
            data: { ...data, revision: { increment: 1 } },
          });
          if (!changed.count) conflict();
          const saved = await tx.storeCredential.updateMany({
            where: { organizationId, storeId: id },
            data: { ...secret, revision: { increment: 1 } },
          });
          if (!saved.count) conflict();
        } else {
          await tx.store.create({ data: { ...data, id, domain, simulation, organizationId, shopGid } });
          await tx.storeCredential.create({ data: { ...secret, storeId: id, organizationId } });
        }
        await audit(tx, a, id, old ? 'reconnected' : 'connected');
      });
    } catch (e) {
      if (e && typeof e === 'object' && 'code' in e && e.code === 'P2002') conflict();
      throw e;
    }
    return { id };
  }
  async function changeStore(a: Actor, id: string, revision: number, disconnect: boolean, scheduled: boolean) {
    const { organizationId } = a,
      where = { organizationId, id, revision, simulation };
    const store = await db.store.findFirst({ where });
    if (!store) conflict();
    const key = { organizationId, storeId: id };
    if (disconnect) {
      await db.$transaction(async (tx) => {
        await authorize(tx, a);
        const r = await tx.store.updateMany({
          where,
          data: { status: 'disconnected', revision: { increment: 1 } },
        });
        if (!r.count) conflict();
        await tx.storeCredential.updateMany({
          where: key,
          data: {
            envelope: null,
            leaseUntil: null,
            expiresAt: null,
            refreshUntil: null,
            revision: { increment: 1 },
          },
        });
        await audit(tx, a, id, 'disconnected');
      });
      return;
    }
    const cred = await db.storeCredential.findFirst({ where: key });
    if (store.status !== 'connected' || !cred?.envelope || cred.keyVersion !== 1) conflict();
    if (scheduled && (!cred.expiresAt || +cred.expiresAt > Date.now() + refreshWindow || store.mode === 'manual'))
      return;
    async function checkAccess(tx: Prisma.TransactionClient) {
      if (!scheduled) return authorize(tx, a);
      // The worker may renew only a due installation in an active tenant with an owner.
      if (
        disconnect ||
        a.userId !== workerId ||
        !(await tx.organizationMember.findFirst({
          where: { organizationId, role: 'OWNER' },
          select: { id: true },
        }))
      )
        conflict();
    }
    if (scheduled) await checkAccess(db);
    // Atomic claim before network I/O. A disconnect or a later claimant fences stale results.
    const now = new Date();
    const claim = await db.storeCredential.updateMany({
      where: { ...key, revision: cred.revision, OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
      data: { leaseUntil: new Date(+now + 45000), revision: { increment: 1 } },
    });
    if (!claim.count) conflict();
    const fence = { ...key, revision: cred.revision + 1 };
    let grant: Grant;
    try {
      const raw = JSON.parse(vault(c).open(cred.envelope, binding(store))) as Pick<Grant, 'token' | 'refresh'>;
      grant = { ...raw, expiresAt: cred.expiresAt, refreshUntil: cred.refreshUntil };
      if (cred.expiresAt && +cred.expiresAt <= Date.now() + refreshWindow) {
        if (store.mode === 'client' && !simulation && a.organizationId !== c.SHOPIFY_OWNED_ORG)
          fail(422, 'APP_RESTRICTED', 'Reconnect this store.');
        if (store.mode === 'client') grant = await adapter.grant(store.domain, 'client');
        else if (raw.refresh && cred.refreshUntil && +cred.refreshUntil > Date.now())
          grant = await adapter.grant(store.domain, 'refresh', raw.refresh);
        else fail(422, 'EXPIRED', 'Authorization expired. Reconnect this store.');
        // Save rotated tokens before a second network request that may time out.
        const { leaseUntil: _, ...rotated } = sealed(store, grant);
        void _;
        const saved = await db.storeCredential.updateMany({ where: fence, data: rotated });
        if (!saved.count) conflict();
      }
      const { shopGid, ...info } = await adapter.inspect(store.domain, grant.token);
      if (shopGid !== store.shopGid) fail(422, 'SHOP_MISMATCH', 'Store identity changed. Reconnect the store.');
      await db.$transaction(async (tx) => {
        await checkAccess(tx);
        const changed = await tx.store.updateMany({
          where,
          data: { ...info, verifiedAt: new Date(), revision: { increment: 1 } },
        });
        if (!changed.count) conflict();
        const released = await tx.storeCredential.updateMany({ where: fence, data: { leaseUntil: null } });
        if (!released.count) conflict();
        await audit(tx, a, id, scheduled ? 'refreshed' : 'verified');
      });
    } catch (e) {
      if (e instanceof CatalogError && e.status === 422) {
        await db.$transaction(async (tx) => {
          await checkAccess(tx);
          const changed = await tx.store.updateMany({
            where,
            data: { status: 'reconnect', revision: { increment: 1 } },
          });
          if (!changed.count) conflict();
          const cleared = await tx.storeCredential.updateMany({
            where: fence,
            data: { envelope: null, leaseUntil: null },
          });
          if (!cleared.count) conflict();
          await audit(tx, a, id, 'authorization_failed');
        });
      } else
        await db.storeCredential.updateMany({
          where: fence,
          data: { leaseUntil: scheduled ? new Date(Date.now() + 90000) : null },
        });
      throw e;
    }
  }
  async function refreshDue() {
    const now = new Date();
    const due = await db.storeCredential.findMany({
      where: {
        expiresAt: { lte: new Date(+now + refreshWindow) },
        envelope: { not: null },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
        store: { status: 'connected', simulation, mode: { in: ['oauth', 'client'] } },
      },
      select: { storeId: true, organizationId: true, store: { select: { revision: true } } },
      take: 8,
      orderBy: [{ expiresAt: 'asc' }, { storeId: 'asc' }],
    });
    let failed = 0;
    for (let i = 0; i < due.length; i += 2) {
      const results = await Promise.allSettled(
        due
          .slice(i, i + 2)
          .map((row) =>
            changeStore(
              { organizationId: row.organizationId, userId: workerId },
              row.storeId,
              row.store.revision,
              false,
              true,
            ),
          ),
      );
      failed += results.filter((r) => r.status === 'rejected').length;
    }
    return { checked: due.length, failed };
  }
  const change = (a: Actor, id: string, revision: number, disconnect: boolean) =>
    changeStore(a, id, revision, disconnect, false);
  return { begin, callback, finish, connect, list, change, refreshDue };
}
