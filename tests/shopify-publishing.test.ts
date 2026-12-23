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
it('replaces retired variants with new options and keeps retained Shopify IDs across retries', async () => {
  const [black, grey] = draft.variants;
  const extra = { ...grey!, id: randomUUID(), label: 'XXL', sku: 'XXL' };
  const next = { ...draft, variants: [black!, extra] };
  const productId = 'gid://shopify/Product/1';
  const variantId = (i: number) => 'gid://shopify/ProductVariant/' + i;
  let updated = false;
  let unmanaged = true;
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
    const { query, variables } = JSON.parse(String(init.body));
    if (query.includes('productSet(')) {
      expect(variables.identifier.id).toBe(productId);
      expect(variables.input.variants[0].id).toBe(variantId(1));
      expect(variables.input.variants[1].id).toBeUndefined();
      expect(JSON.stringify(variables.input)).not.toContain(variantId(2));
      updated = true;
      return reply({ productSet: { userErrors: [] } });
    }
    if (query.includes('productUpdate(')) return reply({ productUpdate: { userErrors: [] } });
    if (query.includes('productVariantsBulkUpdate(')) return reply({ productVariantsBulkUpdate: { userErrors: [] } });
    const variants = updated ? next.variants : draft.variants;
    return reply({ product: { id: productId, status: 'DRAFT', title: draft.title, metafield: { value: draft.id },
      options: [{ id: 'gid://shopify/ProductOption/1', name: 'Option', optionValues: variants.map(v => ({ name: v.label })) }],
      variants: { pageInfo: { hasNextPage: false }, nodes: [...variants.map((v, i) => ({
        id: variantId(i === 0 ? 1 : updated ? 3 : 2), sku: v.sku, price: v.price,
        metafield: { value: v.id }, selectedOptions: [{ name: 'Option', value: v.label }],
      })), ...(unmanaged ? [{ id: variantId(4), sku: 'manual', price: '10', metafield: null,
        selectedOptions: [{ name: 'Option', value: 'Manual' }] }] : [])] } } });
  }));
  const adapter = liveAdapter(config, 'example.myshopify.com', 'test-token');
  const send = () => adapter.apply(next, productId, null, { [black!.id]: variantId(1), [grey!.id]: variantId(2) },
    async () => {}, new Set([grey!.id]));
  await expect(send()).rejects.toMatchObject({ code: 'UNMANAGED_VARIANTS' });
  expect(updated).toBe(false);
  unmanaged = false;
  const expected = { [black!.id]: variantId(1), [extra.id]: variantId(3) };
  expect((await send()).variantMap).toEqual(expected);
  expect((await send()).variantMap).toEqual(expected);
});
it('reorders Shopify option values and variants to match the catalog', async () => {
  const variants = ['S', 'M', 'L'].map(label => ({ id: randomUUID(), label, sku: label, price: '10.000000' }));
  const ordered = { id: randomUUID(), title: 'Sizes', description: '', optionNames: ['Size'], variants };
  let order = [2, 1, 0];
  let values = ['L', 'M', 'S'];
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
    const { query, variables } = JSON.parse(String(init.body));
    calls.push(query);
    if (query.includes('productOptionsReorder(')) {
      values = variables.options[0].values.map((v: { name: string }) => v.name);
      return reply({ productOptionsReorder: { userErrors: [] } });
    }
    if (query.includes('productVariantsBulkReorder(')) {
      order = variables.positions.map((p: { id: string }) => Number(p.id.split('/').at(-1)) - 1);
      return reply({ productVariantsBulkReorder: { userErrors: [] } });
    }
    if (query.includes('productUpdate(')) return reply({ productUpdate: { userErrors: [] } });
    if (query.includes('productVariantsBulkUpdate(')) return reply({ productVariantsBulkUpdate: { userErrors: [] } });
    const product = { id: 'gid://shopify/Product/1', status: 'DRAFT', title: ordered.title,
      metafield: { value: ordered.id }, options: [{ id: 'gid://shopify/ProductOption/1', name: 'Size',
        optionValues: values.map(name => ({ name })) }], variants: { pageInfo: { hasNextPage: false },
        nodes: order.map((n, i) => ({ id: 'gid://shopify/ProductVariant/' + (n + 1), position: i + 1,
          sku: variants[n]!.sku, price: variants[n]!.price, metafield: { value: variants[n]!.id },
          selectedOptions: [{ name: 'Size', value: variants[n]!.label }] })) } };
    return reply({ product });
  }));
  await liveAdapter(config, 'example.myshopify.com', 'test-token')
    .apply(ordered, 'gid://shopify/Product/1', null, {}, async () => {});
  expect(values).toEqual(['S', 'M', 'L']);
  expect(order).toEqual([0, 1, 2]);
  expect(calls.some(q => q.includes('productOptionsReorder('))).toBe(true);
});
it('creates a draft once, verifies variant identities and never publishes without approval', async () => {
  let created = false;
  const queries: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { query: string; variables: { input?: { status: string } } };
    queries.push(body.query);
    const product = { id: 'gid://shopify/Product/1', status: 'DRAFT', title: draft.title,
      options: [{ id: 'gid://shopify/ProductOption/1', name: 'Option', optionValues: draft.variants.map(v => ({ name: v.label })) }],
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
it('reconciles an existing draft with a null Shopify SKU without creating a duplicate', async () => {
  const blankSkuDraft = { ...draft, variants: [{ ...draft.variants[0]!, sku: '' }, draft.variants[1]!] };
  const product = { id: 'gid://shopify/Product/1', status: 'DRAFT', title: draft.title,
    metafield: { value: draft.id },
    options: [{ id: 'gid://shopify/ProductOption/1', name: 'Option',
      optionValues: draft.variants.map(v => ({ name: v.label })) }],
    variants: { pageInfo: { hasNextPage: false }, nodes: blankSkuDraft.variants.map((v, i) => ({
      id: 'gid://shopify/ProductVariant/' + (i + 1), sku: v.sku || null, price: v.price,
      metafield: { value: v.id }, selectedOptions: [{ name: 'Option', value: v.label }],
    })) } };
  const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
    const { query } = JSON.parse(String(init.body));
    if (query.includes('productUpdate(')) return reply({ productUpdate: { userErrors: [] } });
    if (query.includes('productVariantsBulkUpdate(')) return reply({ productVariantsBulkUpdate: { userErrors: [] } });
    return query.includes('productByIdentifier') ? reply({ productByIdentifier: product }) : reply({ product });
  });
  vi.stubGlobal('fetch', fetchMock);
  const begin = vi.fn(async () => { throw Error('Must reuse the existing draft'); });
  const result = await liveAdapter(config, 'example.myshopify.com', 'test-token')
    .apply(blankSkuDraft, null, null, {}, begin);
  expect(result.productGid).toBe(product.id);
  expect(Object.keys(result.variantMap)).toHaveLength(2);
  expect(begin).not.toHaveBeenCalled();
  expect(fetchMock.mock.calls.some(([, request]) =>
    /productSet\(|productVariantsBulkCreate\(/.test(String(request.body)))).toBe(false);
});
it('rejects a foreign publication before any mutation', async () => {
  const fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
    const { query } = JSON.parse(String(init.body));
    return query.includes('productByIdentifier') ? reply({ productByIdentifier: null })
      : reply({ publications: { nodes: [], pageInfo: { hasNextPage: false } } });
  });
  vi.stubGlobal('fetch', fetchMock);
  const adapter = liveAdapter(config, 'example.myshopify.com', 'test-token');
  await expect(adapter.apply(draft, null, 'gid://shopify/Publication/1', {}, async () => {}))
    .rejects.toMatchObject({ code: 'PUBLICATION_MISMATCH' });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('recreates a deleted mapped product as a draft and replaces its variant mapping', async () => {
  let created = false;
  const queries: string[] = [];
  const product = { id: 'gid://shopify/Product/2', status: 'DRAFT', title: draft.title,
    metafield: { value: draft.id },
    options: [{ id: 'gid://shopify/ProductOption/2', name: 'Option', optionValues: draft.variants.map(v => ({ name: v.label })) }],
    variants: { pageInfo: { hasNextPage: false }, nodes: draft.variants.map((v, i) => ({
      id: 'gid://shopify/ProductVariant/' + (i + 10), sku: v.sku, price: v.price,
      selectedOptions: [{ name: 'Option', value: v.label }], metafield: { value: v.id },
    })) } };
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    queries.push(body.query);
    if (body.query.includes('productSet(')) {
      expect(body.variables.input.status).toBe('DRAFT');
      created = true;
      return reply({ productSet: { product: { id: product.id }, userErrors: [] } });
    }
    if (body.query.includes('productByIdentifier')) return reply({ productByIdentifier: created ? product : null });
    return reply({ product: body.variables.id === product.id ? product : null });
  }));
  const begin = vi.fn(async () => {});
  const result = await liveAdapter(config, 'example.myshopify.com', 'test-token')
    .apply(draft, 'gid://shopify/Product/1', 'gid://shopify/Publication/1', { [draft.variants[0]!.id]: 'gid://shopify/ProductVariant/1' }, begin);
  expect(begin).toHaveBeenCalledOnce();
  expect(result.productGid).toBe(product.id);
  expect(result.publicationId).toBeNull();
  expect(result.variantMap[draft.variants[0]!.id]).toBe('gid://shopify/ProductVariant/10');
  expect(queries.some(q => q.includes('publishablePublish'))).toBe(false);
});

it('blocks a conflicting replacement identity without publishing or creating', async () => {
  const queries: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
    const { query } = JSON.parse(String(init.body));
    queries.push(query);
    return query.includes('productByIdentifier')
      ? reply({ productByIdentifier: { id: 'gid://shopify/Product/2', status: 'DRAFT', title: draft.title,
        metafield: { value: randomUUID() }, options: [], variants: { nodes: [], pageInfo: { hasNextPage: false } } } })
      : reply({ product: null });
  }));
  const begin = vi.fn(async () => {});
  await expect(liveAdapter(config, 'example.myshopify.com', 'test-token')
    .apply(draft, 'gid://shopify/Product/1', 'gid://shopify/Publication/1', {}, begin))
    .rejects.toMatchObject({ code: 'IDENTITY_MISMATCH' });
  expect(begin).not.toHaveBeenCalled();
  expect(queries.some(q => q.includes('productSet('))).toBe(false);
});

it('does not create a second replacement after an unconfirmed attempt', async () => {
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
    const { query } = JSON.parse(String(init.body));
    return query.includes('productByIdentifier') ? reply({ productByIdentifier: null }) : reply({ product: null });
  }));
  await expect(liveAdapter(config, 'example.myshopify.com', 'test-token')
    .apply(draft, 'gid://shopify/Product/1', null, {}, async () => { throw Error('Review required'); }))
    .rejects.toThrow('Review required');
});

it('sends named options and verifies each selected combination', async () => {
  const multi = { ...draft, optionNames: ['Size', 'Color'], variants: [
    { id: randomUUID(), label: 'S / Red', optionValues: ['S', 'Red'], sku: 'SR', price: '19.000000' },
    { id: randomUUID(), label: 'S / Black', optionValues: ['S', 'Black'], sku: 'SB', price: '20.000000' },
  ] };
  let created = false;
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const product = { id: 'gid://shopify/Product/1', status: 'DRAFT', title: multi.title,
      metafield: { value: multi.id }, options: multi.optionNames.map((name, i) => ({
        id: 'gid://shopify/ProductOption/' + (i + 1), name,
        optionValues: [...new Set(multi.variants.map(v => v.optionValues[i]!))].map(name => ({ name })),
      })), variants: { pageInfo: { hasNextPage: false }, nodes: multi.variants.map((v, i) => ({
        id: 'gid://shopify/ProductVariant/' + (i + 1), sku: v.sku, price: v.price,
        selectedOptions: v.optionValues.map((value, n) => ({ name: multi.optionNames[n], value })),
        metafield: { value: v.id },
      })) } };
    if (body.query.includes('productSet(')) {
      expect(body.variables.input.productOptions.map((o: { name: string }) => o.name)).toEqual(['Size', 'Color']);
      expect(body.variables.input.variants[1].optionValues).toEqual([
        { optionName: 'Size', name: 'S' }, { optionName: 'Color', name: 'Black' },
      ]);
      created = true;
      return reply({ productSet: { product: { id: product.id }, userErrors: [] } });
    }
    return body.query.includes('productByIdentifier')
      ? reply({ productByIdentifier: created ? product : null }) : reply({ product });
  }));
  const result = await liveAdapter(config, 'example.myshopify.com', 'test-token').apply(multi, null, null, {}, async () => {});
  expect(Object.keys(result.variantMap)).toHaveLength(2);
});
