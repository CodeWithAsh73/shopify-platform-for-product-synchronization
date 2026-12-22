import { expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { changeVariants } from '../apps/backend/src/variants.js';
import { vi } from 'vitest';

it('persists position-only edits and rejects duplicate positions', async () => {
  const rows = ['S', 'M', 'L'].map((label, i) => ({
    id: label, label, sku: label, price: { toFixed: () => '10.000000' }, optionValues: [label], position: i + 1,
  }));
  const execute = vi.fn(async () => 2);
  const tx = { productVariant: { findMany: async () => rows }, $queryRaw: async () => [], $executeRaw: execute };
  const input = rows.map(v => ({ id: v.id, label: v.label, sku: v.sku, price: '10.000000',
    optionValues: v.optionValues, position: v.position }));
  await changeVariants(tx as unknown as Parameters<typeof changeVariants>[0], 'org', 'product',
    [{ ...input[0]!, position: 2 }, { ...input[1]!, position: 1 }], ['Size']);
  expect(execute).toHaveBeenCalledTimes(2);
  await expect(changeVariants(tx as unknown as Parameters<typeof changeVariants>[0], 'org', 'product',
    [{ ...input[0]!, position: 2 }], ['Size'])).rejects.toMatchObject({ code: 'INVALID_POSITIONS' });
});

it('backfills legacy sizes in natural order and retains row security', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE ROLE relay_api;
      CREATE TABLE products (id uuid, organization_id uuid, option_names text[]);
      CREATE TABLE product_variants (id uuid, organization_id uuid, product_id uuid, label text, option_values text[]);
      ALTER TABLE product_variants ENABLE ROW LEVEL SECURITY;
      INSERT INTO products VALUES ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',ARRAY['Size']);
      INSERT INTO product_variants SELECT gen_random_uuid(),'00000000-0000-0000-0000-000000000002',
        '00000000-0000-0000-0000-000000000001', x, ARRAY[x] FROM unnest(ARRAY['L','S','M']) x;`);
    const sql = await readFile(new URL('../packages/database/prisma/migrations/20261222072523_variant_positions/migration.sql', import.meta.url), 'utf8');
    await db.exec(sql);
    expect((await db.query<{ label: string }>('SELECT label FROM product_variants ORDER BY position')).rows.map(r => r.label))
      .toEqual(['S', 'M', 'L']);
    expect((await db.query<{ relrowsecurity: boolean }>("SELECT relrowsecurity FROM pg_class WHERE relname='product_variants'")).rows[0]?.relrowsecurity)
      .toBe(true);
  } finally { await db.close(); }
}, 30000);
