import { z } from 'zod';
import type { ServerConfig } from '@relay/config';
import { fail, hash, nonce, shopDomain } from './security.js';

export type Grant = { token: string; refresh: string | null; expiresAt: Date | null; refreshUntil: Date | null };
export const manual = (token: string): Grant => ({ token, refresh: null, expiresAt: null, refreshUntil: null });
function badAuth(): never {
  fail(422, 'AUTH_REJECTED', 'Authorization was rejected. Check the store and reconnect.');
}
function unavailable(): never {
  fail(503, 'SHOP_UNAVAILABLE', 'Shopify did not confirm the request. Try again later.');
}
const tokenResult = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive().optional(),
  refresh_token: z.string().min(1).optional(),
  refresh_token_expires_in: z.number().positive().optional(),
});
const shopResult = z.object({
  data: z.object({
    shop: z.object({
      id: z.string().regex(/^gid:\/\/shopify\/Shop\/\d+$/),
      name: z.string(),
      myshopifyDomain: z.string(),
      currencyCode: z.string().regex(/^[A-Z]{3}$/),
    }),
    currentAppInstallation: z.object({ accessScopes: z.array(z.object({ handle: z.string() })) }),
  }),
});
async function post(domain: string, path: string, body: string, headers: Record<string, string>) {
  const r = await fetch('https://' + shopDomain(domain) + path, {
    method: 'POST',
    body,
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  }).catch(unavailable);
  if (r.status === 429 || r.status >= 500) unavailable();
  if (!r.ok) badAuth();
  return r.json().catch(unavailable) as Promise<unknown>;
}
export function provider(c: ServerConfig) {
  const mock = c.SHOPIFY_TRANSPORT === 'mock';
  async function grant(
    domain: string,
    kind: 'oauth' | 'refresh' | 'client' | 'legacy',
    value = '',
  ): Promise<Grant> {
    const client = kind === 'client';
    if (mock && kind === 'legacy') return manual('sim-' + nonce());
    if (mock)
      return {
        token: 'sim-' + nonce(),
        refresh: client ? null : nonce(),
        // A simulated initial grant is due on the next scheduler pass.
        expiresAt: new Date(Date.now() + (kind === 'oauth' ? 240000 : 3600000)),
        refreshUntil: client ? null : new Date(Date.now() + 86400000),
      };
    if (!c.SHOPIFY_CLIENT_ID || !c.SHOPIFY_CLIENT_SECRET || (client && domain !== c.SHOPIFY_OWNED_DOMAIN))
      fail(403, 'APP_RESTRICTED', 'This app cannot authorize that store.');
    const params = new URLSearchParams({ client_id: c.SHOPIFY_CLIENT_ID, client_secret: c.SHOPIFY_CLIENT_SECRET });
    if (client) params.set('grant_type', 'client_credentials');
    else if (kind === 'refresh') {
      params.set('grant_type', 'refresh_token');
      params.set('refresh_token', value);
    } else {
      params.set('code', value);
      if (kind !== 'legacy') params.set('expiring', '1');
    }
    const parsed = tokenResult.safeParse(
      await post(domain, '/admin/oauth/access_token', params.toString(), {
        'Content-Type': 'application/x-www-form-urlencoded',
      }),
    );
    if (!parsed.success) badAuth();
    const t = parsed.data;
    if (kind === 'legacy' && !t.expires_in && !t.refresh_token && !t.refresh_token_expires_in)
      return manual(t.access_token);
    if (!t.expires_in) badAuth();
    if (!client && (!t.refresh_token || !t.refresh_token_expires_in)) badAuth();
    return {
      token: t.access_token,
      refresh: t.refresh_token ?? null,
      expiresAt: new Date(Date.now() + t.expires_in * 1000),
      refreshUntil: t.refresh_token_expires_in ? new Date(Date.now() + t.refresh_token_expires_in * 1000) : null,
    };
  }
  async function inspect(domain: string, token: string) {
    shopDomain(domain);
    let raw: unknown;
    if (mock) {
      if (!token.startsWith('sim-') || token === 'sim-rejected') badAuth();
      raw = {
        data: {
          shop: {
            id: 'gid://shopify/Shop/' + BigInt('0x' + hash(domain).slice(0, 14)),
            name: domain.split('.')[0],
            myshopifyDomain: token === 'sim-mismatch' ? 'different-' + domain : domain,
            currencyCode: 'USD',
          },
          currentAppInstallation: {
            accessScopes: [{ handle: token === 'sim-limited' ? 'read_products' : 'write_products' }],
          },
        },
      };
    } else {
      raw = await post(
        domain,
        '/admin/api/' + c.SHOPIFY_API_VERSION + '/graphql.json',
        JSON.stringify({
          query:
            'query Connection { shop { id name myshopifyDomain currencyCode } currentAppInstallation { accessScopes { handle } } }',
        }),
        { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      );
    }
    const parsed = shopResult.safeParse(raw);
    if (raw && typeof raw === 'object' && 'errors' in raw) unavailable();
    if (!parsed.success) badAuth();
    const { shop, currentAppInstallation } = parsed.data.data;
    if (shop.myshopifyDomain !== domain)
      fail(422, 'SHOP_MISMATCH', 'The authorized store does not match this domain.');
    const scopes = currentAppInstallation.accessScopes.map((s) => s.handle);
    if (!scopes.includes('write_products'))
      fail(422, 'SCOPE_MISSING', 'Grant product write access and reconnect.');
    return { shopGid: shop.id, name: shop.name, currency: shop.currencyCode, scopes };
  }
  return { mock, grant, inspect };
}
