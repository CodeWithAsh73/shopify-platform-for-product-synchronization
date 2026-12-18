import { it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

it('applies the foundation migration in PostgreSQL with RLS and membership constraints', async () => {
  const db = new PGlite();
  try {
    const sql = await readFile(new URL('../packages/database/prisma/migrations/20261218000000_foundation/migration.sql', import.meta.url), 'utf8');
    await db.exec(sql);
    await db.exec(await readFile(new URL('../packages/database/prisma/migrations/20261218000100_catalog/migration.sql', import.meta.url), 'utf8'));
    const tables = await db.query<{ relname: string; relrowsecurity: boolean }>(
      "SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('organizations','organization_members','audit_logs') ORDER BY relname"
    );
    expect(tables.rows).toHaveLength(3);
    expect(tables.rows.every(row => row.relrowsecurity)).toBe(true);
    await db.exec(`INSERT INTO organizations(id,name,slug) VALUES ('22222222-2222-4222-8222-222222222222','Test','test');
      INSERT INTO organization_members(id,organization_id,user_id,role) VALUES
      ('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','OWNER');`);
    await expect(db.exec(`INSERT INTO organization_members(id,organization_id,user_id,role) VALUES
      ('44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','VIEWER');`)).rejects.toThrow();
    await db.exec(`INSERT INTO organizations(id,name,slug) VALUES ('55555555-5555-4555-8555-555555555555','Other','other');
      INSERT INTO products(id,organization_id,title,base_currency,create_key,request_hash,updated_at) VALUES
      ('66666666-6666-4666-8666-666666666666','22222222-2222-4222-8222-222222222222','Product','USD','77777777-7777-4777-8777-777777777777','hash',now());`);
    await expect(db.exec(`INSERT INTO product_variants(id,organization_id,product_id,label,sku,price) VALUES
      ('88888888-8888-4888-8888-888888888888','55555555-5555-4555-8555-555555555555','66666666-6666-4666-8666-666666666666','Default','SKU',10);`)).rejects.toThrow();
    const catalog = await db.query<{ relrowsecurity: boolean }>(
      "SELECT relrowsecurity FROM pg_class WHERE relname IN ('products','product_variants','product_versions','outbox_events')"
    );
    expect(catalog.rows).toHaveLength(4);
    expect(catalog.rows.every(row => row.relrowsecurity)).toBe(true);
  } finally { await db.close(); }
}, 30000);

