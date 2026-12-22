import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import type { ServerConfig } from '@relay/config';
import { CatalogError } from '../catalog.js';

export function fail(status: number, code: string, message: string): never {
  throw new CatalogError(status, code, message);
}
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export const nonce = () => randomBytes(32).toString('hex');
export function shopDomain(input: string) {
  const host = input.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(host))
    fail(422, 'SHOP_DOMAIN', 'Enter the original store.myshopify.com domain without a URL or path.');
  return host;
}
export function vault(config: ServerConfig) {
  if (!config.SHOPIFY_CREDENTIAL_KEY) fail(503, 'KEY_UNAVAILABLE', 'Store connections are not configured.');
  const key = Buffer.from(config.SHOPIFY_CREDENTIAL_KEY, 'hex');
  return {
    seal(value: string, binding: string) {
      const iv = randomBytes(12),
        cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from('v1:' + binding));
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
    },
    open(value: string, binding: string) {
      try {
        const data = Buffer.from(value, 'base64'),
          cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
        cipher.setAAD(Buffer.from('v1:' + binding));
        cipher.setAuthTag(data.subarray(12, 28));
        return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
      } catch {
        fail(409, 'CREDENTIAL_UNAVAILABLE', 'Unable to verify stored authorization. Reconnect the store.');
      }
    },
  };
}
export function invalidCallback(): never {
  fail(400, 'INVALID_CALLBACK', 'This authorization is invalid or expired. Start again.');
}
function signature(c: ServerConfig, params: Record<string, string>) {
  const secret = c.SHOPIFY_TRANSPORT === 'mock' ? c.SHOPIFY_CREDENTIAL_KEY : c.SHOPIFY_CLIENT_SECRET;
  if (!secret) invalidCallback();
  const message = Object.keys(params)
    .filter((k) => k !== 'hmac')
    .sort()
    .map((k) => k + '=' + params[k])
    .join('&');
  return createHmac('sha256', secret).update(message).digest('hex');
}
export function verifyCallback(c: ServerConfig, raw: string) {
  const pairs = new URLSearchParams(raw),
    params = Object.fromEntries(pairs);
  const { shop, state, code, hmac, timestamp } = params;
  if (
    pairs.size !== Object.keys(params).length ||
    !shop ||
    !state ||
    !code ||
    !timestamp ||
    !hmac ||
    !/^[a-f0-9]{64}$/.test(hmac) ||
    !/^[a-f0-9]{64}$/.test(state) ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    [...pairs].some(([k, v]) => !/^[a-z_]+$/.test(k) || /[&\r\n]/.test(v)) ||
    !timingSafeEqual(Buffer.from(signature(c, params)), Buffer.from(hmac))
  )
    invalidCallback();
  return { domain: shopDomain(shop), state, code };
}
export function start(c: ServerConfig, domain: string, state: string) {
  if (c.SHOPIFY_TRANSPORT === 'mock') {
    const params = { shop: domain, state, code: nonce(), timestamp: String(Math.floor(Date.now() / 1000)) };
    return { simulated: new URLSearchParams({ ...params, hmac: signature(c, params) }).toString(), url: null };
  }
  if (!c.SHOPIFY_CLIENT_ID || !c.SHOPIFY_CLIENT_SECRET || !c.SHOPIFY_CALLBACK_URL?.startsWith('https://'))
    fail(503, 'OAUTH_CONFIG', 'Shopify OAuth is not configured.');
  const params = new URLSearchParams({
    client_id: c.SHOPIFY_CLIENT_ID,
    scope: 'write_products,write_inventory,read_locations',
    state,
    redirect_uri: c.SHOPIFY_CALLBACK_URL,
  });
  return { simulated: null, url: 'https://' + shopDomain(domain) + '/admin/oauth/authorize?' + params };
}
