import { expect, it } from 'vitest';
import { preview, propagate } from '../apps/backend/src/listings.js';
import { mergeVariants } from '../apps/backend/src/variants.js';
import { Prisma } from '../packages/database/src/index.js';

const money = (v: string) => new Prisma.Decimal(v);
const variants = [
  { id: 'small', label: 'Small', sku: 'S', price: money('15.000001') },
  { id: 'large', label: 'Large', sku: 'L', price: money('19.95') },
];
const product = {
  id: 'shirt',
  organizationId: 'org',
  title: 'Central title',
  description: 'Central text',
  baseCurrency: 'USD',
  variants,
  revision: 3,
  archivedAt: null,
} as unknown as Parameters<typeof preview>[0];
const listing = {
  id: 'east',
  storeId: 'east-shop',
  productId: 'shirt',
  enabled: true,
  publicationState: 'DRAFT',
  desiredRevision: 2,
  appliedRevision: 0,
  titleOverride: 'Regional title',
  descriptionOverride: null,
  prices: [{ variantId: 'small', currency: 'USD', price: money('0') }],
  store: { domain: 'east.myshopify.com', currency: 'USD', status: 'connected', simulation: true },
} as unknown as Parameters<typeof preview>[1];

it('identifies manual prices and calculates the saved policy for inherited variants', () => {
  const policy = { baseCurrency: 'USD', currency: 'INR', rate: '80', source: 'Test',
    observedAt: '2026-12-18T00:00:00.000Z', fixed: '0', percent: '0', rounding: 'HALF_UP', version: 1 };
  const regional = { ...listing, store: { ...listing.store, currency: 'INR' }, pricingPolicy: policy,
    prices: [{ variantId: 'small', currency: 'INR', price: money('500') }] };
  const result = preview(product, regional);
  expect(result.baseCurrency).toBe('USD');
  expect(result.variants.map(v => [v.price, v.priceSource])).toEqual([
    ['500.000000', 'manual'], ['1596.000000', 'policy'],
  ]);
  expect(result.variants.map(v => v.inheritedPrice)).toEqual(['1200.000000', '1596.000000']);
  const inherited = preview(product, { ...regional, prices: [{ ...regional.prices[0]!, price: null }] });
  expect(inherited.variants[0]).toMatchObject({ price: '1200.000000', priceSource: 'policy' });
});

it('keeps local fields and exact regional prices through shared changes, including zero and blank values', () => {
  const edited = {
    ...product,
    title: 'New title',
    description: 'Edited',
    revision: 4,
    variants: product.variants.map((v) => ({ ...v, price: money('29.123456') })),
  };
  const east = preview(edited, listing);
  expect(east).toMatchObject({
    title: 'Regional title',
    description: 'Edited',
    publicationState: 'DRAFT',
    status: 'Draft',
    appliedRevision: 0,
  });
  expect(east.variants.map((v) => v.price)).toEqual(['0.000000', '29.123456']);
  const west = preview(edited, { ...listing, prices: [], titleOverride: null, descriptionOverride: '' });
  expect(west.title).toBe('New title');
  expect(west.description).toBe('');
  expect(west.variants[0]?.price).toBe('29.123456');
});
it('never relabels a monetary amount as a different currency or shows an offline store as ready', () => {
  const euro = preview(product, { ...listing, store: { ...listing.store, currency: 'EUR' } });
  expect(euro.status).toBe('Needs pricing');
  expect(euro.variants.every((v) => v.price === null)).toBe(true);
  expect(euro.variants.every((v) => v.inheritedPrice === null)).toBe(true);
  expect(preview(product, { ...listing, store: { ...listing.store, status: 'disconnected' } }).status).toBe(
    'Store offline',
  );
  expect(preview(product, { ...listing, enabled: false }).status).toBe('Paused');
  expect(preview({ ...product, archivedAt: new Date() }, listing).status).toBe('Archived');
});
it('only edits specified variants and rejects foreign IDs, duplicates and missing-label collisions', () => {
  const patch = { id: 'small', sku: 'new', price: '2.01', label: 'New name' };
  expect(mergeVariants(variants, [patch])).toEqual([patch]);
  expect(variants[1]?.sku).toBe('L');
  expect(() => mergeVariants(variants, [{ ...patch, id: 'other' }])).toThrow();
  expect(() => mergeVariants(variants, [patch, patch])).toThrow();
  expect(() => mergeVariants(variants, [{ ...patch, label: 'LARGE' }])).toThrow();
  expect(mergeVariants(variants, [{ label: 'Medium', sku: 'M', price: '22' }])).toHaveLength(1);
});
it('records every assigned listing revision and a distinct event, without changing its overrides', async () => {
  const saved: unknown[] = [],
    events: unknown[] = [],
    audit: unknown[] = [];
  const batch = (target: unknown[]) => ({
    createMany: async ({ data }: { data: unknown[] }) => target.push(...data),
  });
  const tx = {
    store: { findMany: async () => [] },
    productListing: {
      updateMany: async () => ({ count: 2 }),
      findMany: async () => [listing, { ...listing, id: 'west', storeId: 'west-shop', titleOverride: null }],
    },
    listingVersion: batch(saved),
    outboxEvent: batch(events),
    auditLog: batch(audit),
  } as unknown as Parameters<typeof propagate>[0];
  await propagate(tx, product, 'owner');
  expect(saved[0]).toMatchObject({ revision: 2, productRevision: 3, snapshot: { title: 'Regional title' } });
  expect(saved[1]).toMatchObject({ snapshot: { title: 'Central title' } });
  expect(events[0]).toMatchObject({
    idempotencyKey: 'listing:east:2',
    payload: { storeId: 'east-shop', simulation: true },
  });
  expect(events[1]).toMatchObject({ idempotencyKey: 'listing:west:2' });
  expect(audit).toHaveLength(2);
});
