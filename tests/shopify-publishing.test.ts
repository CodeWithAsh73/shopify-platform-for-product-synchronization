import { afterEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readServerConfig } from '../packages/config/src/index.js';
import { liveAdapter } from '../apps/backend/src/shopify/live-adapter.js';

afterEach(() => vi.unstubAllGlobals());
const config = readServerConfig({ NODE_ENV: 'test' });
const draft = { id: randomUUID(), title: 'Test shirt', description: 'Cotton',
  variants: [{ id: randomUUID(), label: 'Small', sku: 'S', price: '19.000000' },
    { id: randomUUID(), label: 'Large', sku: 'L', price: '22.000000' }] };
function reply(data: unknown) {
  return new Response(JSON.stringify({ data }), { status: 200 });
}
it('creates a draft once, verifies variant identities and never publishes without approval', async () => {
  let created = false;
  const queries: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { query: string; variables: { input?: { status: string } } };
    queries.push(body.query);
    const product = { id: 'gid://shopify/Product/1', status: 'DRAFT', title: draft.title,
      metafield: { value: draft.id }, variants: { pageInfo: { hasNextPage: false },
        nodes: draft.variants.map((v, i) => ({ id: 'gid://shopify/ProductVariant/' + (i + 1),
          sku: v.sku, price: v.price, selectedOptions: [{ name: 'Option', value: v.label }],
          metafield: { value: v.id } })) } };
    if (body.query.includes('productSet(')) {
      expect(body.variables.input?.status).toBe('DRAFT');
      created = true;
      return reply({ productSet: { product: { id: product.id }, userErrors: [] } });
    }
    return body.query.includes('productByIdentifier')
      ? reply({ productByIdentifier: created ? product : null }) : reply({ product });
  }));
  const begin = vi.fn(async () => {});
  const adapter = liveAdapter(config, 'example.myshopify.com', 'test-token');
  const result = await adapter.apply(draft, null, null, {}, begin);
  expect(begin).toHaveBeenCalledOnce();
  expect(Object.keys(result.variantMap)).toHaveLength(2);
  expect(queries.some(q => q.includes('publishablePublish'))).toBe(false);
});
it('does not issue a create when a previous attempt has an uncertain outcome', async () => {
  const fetchMock = vi.fn(async () => reply({ productByIdentifier: null }));
  vi.stubGlobal('fetch', fetchMock);
  const adapter = liveAdapter(config, 'example.myshopify.com', 'test-token');
  await expect(adapter.apply(draft, null, null, {}, async () => { throw Error('Review required'); }))
    .rejects.toThrow('Review required');
  expect(fetchMock).toHaveBeenCalledOnce();
});
it('rejects a foreign publication before any mutation', async () => {
  const fetchMock = vi.fn(async () => reply({ publications: { nodes: [], pageInfo: { hasNextPage: false } } }));
  vi.stubGlobal('fetch', fetchMock);
  const adapter = liveAdapter(config, 'example.myshopify.com', 'test-token');
  await expect(adapter.apply(draft, null, 'gid://shopify/Publication/1', {}, async () => {}))
    .rejects.toMatchObject({ code: 'PUBLICATION_MISMATCH' });
  expect(fetchMock).toHaveBeenCalledOnce();
});
