import { it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { changeVariants } from '../apps/backend/src/variants.js';
import { Prisma } from '../packages/database/src/index.js';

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
    await db.exec(await readFile(new URL('../packages/database/prisma/migrations/20261218110000_relay_api/migration.sql', import.meta.url), 'utf8'));
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
    await db.exec(await readFile(new URL('../packages/database/prisma/migrations/20261218120000_store_connections/migration.sql', import.meta.url), 'utf8'));
    const locked = await db.query(`SELECT relname FROM pg_class WHERE relname IN
      ('stores','store_credentials','store_oauth_attempts') AND relrowsecurity
      AND NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')`);
    expect(locked.rows).toHaveLength(3);
    await db.exec(await readFile(new URL('../packages/database/prisma/migrations/20261219060000_regional_listings/migration.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../packages/database/prisma/migrations/20261219070000_variant_edit_policy/migration.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../packages/database/prisma/migrations/20261219080000_simulated_sync/migration.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../packages/database/prisma/migrations/20261219100000_shopify_owner_publishing/migration.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../packages/database/prisma/migrations/20261219110000_product_options/migration.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../packages/database/prisma/migrations/20261221100000_store_content_region/migration.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../packages/database/prisma/migrations/20261222072523_variant_positions/migration.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../packages/database/prisma/migrations/20261222102320_shopify_inventory_delivery/migration.sql', import.meta.url), 'utf8'));
    const publishing = await db.query(`SELECT relname FROM pg_class WHERE relname='shopify_deliveries'
      AND relrowsecurity AND NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('relay_api',oid,'DELETE')`);
    expect(publishing.rows).toHaveLength(1);
    const privateTables = await db.query(`SELECT relname FROM pg_class WHERE relname IN
      ('sync_attempts','simulated_products') AND relrowsecurity
      AND NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('relay_api',oid,'DELETE')`);
    expect(privateTables.rows).toHaveLength(2);
    const listingTables = await db.query(`SELECT relname FROM pg_class WHERE relname IN
      ('product_listings','listing_prices','listing_versions') AND relrowsecurity
      AND NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')
      AND NOT has_table_privilege('relay_api',oid,'DELETE')`);
    expect(listingTables.rows).toHaveLength(3);
    await db.exec('SET ROLE relay_api');
    await db.exec(`INSERT INTO stores (id,organization_id,domain,simulation,shop_gid,name,currency,mode,status,scopes,verified_at)
      VALUES ('99999999-9999-4999-8999-999999999999','22222222-2222-4222-8222-222222222222',
      'sample.myshopify.com',true,'gid://shopify/Shop/1','Demo','USD','oauth','connected','{write_products}',now())`);
    await expect(db.exec(`INSERT INTO store_credentials (store_id,organization_id)
      VALUES ('99999999-9999-4999-8999-999999999999','55555555-5555-4555-8555-555555555555')`)).rejects.toThrow();
    await db.exec(`INSERT INTO store_credentials (store_id,organization_id)
      VALUES ('99999999-9999-4999-8999-999999999999','22222222-2222-4222-8222-222222222222')`);
    await expect(db.exec('UPDATE stores SET domain = domain')).rejects.toThrow();
    await expect(db.exec('DELETE FROM store_credentials WHERE false')).rejects.toThrow();
    const org = '22222222-2222-4222-8222-222222222222';
    const product = '66666666-6666-4666-8666-666666666666';
    const listing = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const store = '99999999-9999-4999-8999-999999999999';
    const assign = (tenant: string) => `INSERT INTO product_listings(id,organization_id,product_id,store_id)
       VALUES (gen_random_uuid(),'${tenant}','${product}','${store}')`;
    await expect(db.exec(assign('55555555-5555-4555-8555-555555555555'))).rejects.toThrow();
    await db.exec(`INSERT INTO product_listings(id,organization_id,product_id,store_id)
       VALUES ('${listing}','${org}','${product}','${store}')`);
    await expect(db.exec(assign(org))).rejects.toThrow();
    await expect(db.exec(`INSERT INTO simulated_products(organization_id,store_id,listing_id,external_id,revision,document)
      VALUES ('55555555-5555-4555-8555-555555555555','${store}','${listing}','mock',1,'{"status":"DRAFT"}')`)).rejects.toThrow();
    await expect(db.exec("UPDATE sync_attempts SET result='modified'")).rejects.toThrow();
    await expect(db.exec("UPDATE outbox_events SET payload='{}'")).rejects.toThrow();
    await expect(db.exec("UPDATE product_listings SET publication_state='ACTIVE'")).rejects.toThrow();
    expect((await db.query('SELECT publication_state,desired_revision,applied_revision FROM product_listings')).rows)
      .toEqual([{publication_state:'DRAFT',desired_revision:1,applied_revision:0}]);
    await db.exec(`INSERT INTO product_variants(id,organization_id,product_id,label,sku,price,position)
      VALUES ('${other}','${org}','${product}','Default','SKU',10,1);
      INSERT INTO listing_prices(organization_id,product_id,listing_id,variant_id,currency,price)
      VALUES ('${org}','${product}','${listing}','${other}','USD',11.333333)`);
    expect((await db.query("UPDATE product_variants SET price=500 RETURNING id")).rows).toHaveLength(0);
    await db.transaction(async tx=>{
      const scope = "SELECT set_config('relay.edit_organization',$1,true),set_config('relay.edit_product',$2,true)";
      for (const mismatch of [[org, store], ['55555555-5555-4555-8555-555555555555', product]]) {
        await tx.query(scope, mismatch);
        expect((await tx.query("UPDATE product_variants SET price=500 RETURNING id")).rows).toHaveLength(0);
      }
      // Exercise the SQL emitted by Express as the restricted role, including the scope setup.
      const query = (strings: TemplateStringsArray, ...values: string[]) => {
        const statement = Prisma.sql(strings, ...values);
        return tx.query(statement.text, statement.values);
      };
      const adapter = {
        productVariant: { findMany: async () => [
          { id: other, label: 'Default', sku: 'SKU', price: new Prisma.Decimal(10), position: 1 },
        ] },
        $queryRaw: query,
        $executeRaw: async (strings: TemplateStringsArray, ...values: string[]) =>
          (await query(strings, ...values)).affectedRows,
      } as unknown as Prisma.TransactionClient;
      await changeVariants(adapter, org, product, [{ id: other, label: 'Blue', sku: 'B', price: '12.5' }]);
      await changeVariants(adapter, org, product, [{ id: other, label: 'M / Blue', sku: 'B', price: '12.5',
        optionValues: ['M', 'Blue'] }], ['Size', 'Color']);
    });
    expect((await db.query("UPDATE product_variants SET price=500 RETURNING id")).rows).toHaveLength(0);
    expect((await db.query("SELECT label,sku,price::text,option_values FROM product_variants WHERE id=$1",[other])).rows)
      .toEqual([{label:'M / Blue',sku:'B',price:'12.500000',option_values:['M','Blue']}]);
    await expect(db.exec('UPDATE listing_prices SET price=-1')).rejects.toThrow();
    await expect(db.exec('UPDATE listing_versions SET revision=2')).rejects.toThrow();
    expect((await db.query('SELECT price::text as price FROM listing_prices')).rows).toEqual([{price:'11.333333'}]);
    expect((await db.query('SELECT id FROM products')).rows).toHaveLength(1);
    await db.exec("UPDATE products SET title = 'Revised', revision = revision + 1");
    await db.exec("UPDATE products SET option_names = ARRAY['Size']");
    await db.exec("UPDATE stores SET content_region='US'");
    await expect(db.exec("UPDATE stores SET content_region='XX'")).rejects.toThrow();
    await expect(db.exec("UPDATE products SET option_names = ARRAY['A','B','C','D']")).rejects.toThrow();
    expect((await db.query('SELECT revision FROM products')).rows).toEqual([{ revision: 2 }]);
    await expect(db.exec('UPDATE products SET organization_id = organization_id')).rejects.toThrow();
    await expect(db.exec('UPDATE organization_members SET role = role')).rejects.toThrow();
    await expect(db.exec('DELETE FROM products WHERE false')).rejects.toThrow();
    await expect(db.exec('SELECT * FROM pg_authid')).rejects.toThrow();
  } finally { await db.close(); }
}, 120000);

