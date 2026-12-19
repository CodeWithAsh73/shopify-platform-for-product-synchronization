import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { ServerConfig } from '@relay/config';
import { provider } from './provider.js';
import { fail } from './security.js';

export const DEV_SHOP = '3dproductt.myshopify.com';

export function devConfig(config: ServerConfig): ServerConfig {
  return {
    ...config,
    SHOPIFY_TRANSPORT: 'live',
    SHOPIFY_CLIENT_ID: config.SHOPIFY_DEV_CLIENT_KEY,
    SHOPIFY_CLIENT_SECRET: config.SHOPIFY_DEV_CLIENT_SECRECT,
    SHOPIFY_OWNED_DOMAIN: DEV_SHOP,
  };
}

// Read-only eligibility check. Tokens stay in memory and are never returned.
export function devCheck(config: ServerConfig): RequestHandler {
  return async (req, res) => {
    const supplied = Buffer.from(req.get('Authorization') ?? '');
    const expected = Buffer.from('Bearer ' + config.SHOPIFY_REFRESH_SECRET);
    if (!config.SHOPIFY_REFRESH_SECRET || supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      fail(401, 'UNAUTHENTICATED', 'Private authorization required.');
    const c = devConfig(config);
    if (!c.SHOPIFY_CLIENT_ID || !c.SHOPIFY_CLIENT_SECRET)
      fail(503, 'OAUTH_CONFIG', 'The development Shopify app is not configured.');
    const adapter = provider(c);
    const grant = await adapter.grant(DEV_SHOP, 'client');
    const shop = await adapter.inspect(DEV_SHOP, grant.token);
    res.set('Cache-Control', 'no-store').json({ domain: DEV_SHOP, verified: true, currency: shop.currency });
  };
}
