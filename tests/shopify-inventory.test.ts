import { afterEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readServerConfig } from '../packages/config/src/index.js';
import { liveAdapter } from '../apps/backend/src/shopify/live-adapter.js';
import { inventoryInput } from '../apps/backend/src/shopify/inventory.js';

afterEach(() => vi.unstubAllGlobals());
const config = readServerConfig({ NODE_ENV: 'test' });
const reply = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });

it('validates quantities and applies a persisted location-specific comparison plan', async () => {
  const variantId = randomUUID(), locationId = 'gid://shopify/Location/1';
  const request = { locationId, operationId: randomUUID(), quantities: [{ variantId, quantity: 25 }] };
  expect(inventoryInput.safeParse({ locationId, quantities: [{ variantId, quantity: -1 }] }).success).toBe(false);
  const calls: { query: string; variables: { input?: { quantities: { locationId: string; quantity: number; changeFromQuantity: number }[] } } }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push(body);
    if (body.query.includes('Locations')) return reply({ locations: {
      nodes: [{ id: locationId, name: 'Warehouse', isActive: true }], pageInfo: { hasNextPage: false },
    } });
    if (body.query.includes('query Inventory')) return reply({ nodes: [{ id: 'gid://shopify/ProductVariant/2',
      inventoryItem: { id: 'gid://shopify/InventoryItem/3', tracked: false, inventoryLevel: null } }] });
    if (body.query.includes('query Items')) return reply({ nodes: [{ id: 'gid://shopify/ProductVariant/2',
      inventoryItem: { id: 'gid://shopify/InventoryItem/3' } }] });
    if (body.query.includes('inventoryItemUpdate(')) return reply({ inventoryItemUpdate: { userErrors: [] } });
    if (body.query.includes('inventoryActivate(')) return reply({ inventoryActivate: { userErrors: [] } });
    return reply({ inventorySetQuantities: { userErrors: [] } });
  }));
  const adapter = liveAdapter(config, 'example.myshopify.com', 'test-token');
  const map = { [variantId]: 'gid://shopify/ProductVariant/2' };
  const plan = await adapter.planInventory(request, map);
  expect(plan).toMatchObject([{ variantId, quantity: 25, expected: 0, activate: true, track: true }]);
  await adapter.applyInventory(request, plan, map);
  await adapter.applyInventory(request, plan, map);
  const sets = calls.filter(c => c.query.includes('inventorySetQuantities('));
  expect(sets).toHaveLength(2);
  expect(sets[0]!.variables).toEqual(sets[1]!.variables);
  expect(sets[0]!.variables.input?.quantities[0]).toMatchObject({ locationId, quantity: 25, changeFromQuantity: 0 });
});

it('blocks an inventory plan when the mapped inventory item changes', async () => {
  const variantId = randomUUID();
  vi.stubGlobal('fetch', vi.fn(async () => reply({ nodes: [{ id: 'gid://shopify/ProductVariant/2',
    inventoryItem: { id: 'gid://shopify/InventoryItem/4' } }] })));
  const adapter = liveAdapter(config, 'example.myshopify.com', 'test-token');
  await expect(adapter.applyInventory({ locationId: 'gid://shopify/Location/1', operationId: randomUUID(),
    quantities: [{ variantId, quantity: 2 }] }, [{ variantId, itemId: 'gid://shopify/InventoryItem/3',
    quantity: 2, expected: 1, activate: false, track: false }], { [variantId]: 'gid://shopify/ProductVariant/2' }))
    .rejects.toMatchObject({ code: 'VARIANT_MISSING' });
});
