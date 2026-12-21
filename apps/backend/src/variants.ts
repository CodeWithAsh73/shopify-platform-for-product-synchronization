import type { Prisma } from '@relay/database';
import { CatalogError } from './catalog-error.js';
import { effectiveOptions, validateOptions } from './product-options.js';
type Input = { id?: string | undefined; label: string; sku: string; price: string; optionValues?: string[] | undefined };
type Existing = { id: string; label: string; sku: string; price: { toFixed: (n: number) => string }; optionValues?: string[] };

export function mergeVariants(existing: Existing[], updates: Input[]) {
  const known = new Map(existing.map((v) => [v.id, v]));
  const seen = new Set<string>();
  for (const v of updates) {
    if (v.id && !known.has(v.id)) throw new CatalogError(404, 'NOT_FOUND', 'Variant not found on this product.');
    if (v.id && seen.has(v.id))
      throw new CatalogError(422, 'DUPLICATE_VARIANT', 'Each variant can be edited once.');
    if (v.id) seen.add(v.id);
  }
  const all = [...existing.filter((v) => !seen.has(v.id)), ...updates];
  if (all.length > 100 || new Set(all.map((v) => v.label.toLowerCase())).size !== all.length)
    throw new CatalogError(422, 'INVALID_VARIANTS', 'Use unique variant names and at most 100 variants.');
  return updates.filter((v) => {
    const old = v.id ? known.get(v.id) : undefined;
    return !old || old.label !== v.label || old.sku !== v.sku || old.price.toFixed(6) !== v.price ||
      (v.optionValues !== undefined && JSON.stringify(old.optionValues ?? []) !== JSON.stringify(v.optionValues));
  });
}
export async function changeVariants(
  tx: Prisma.TransactionClient,
  organizationId: string,
  productId: string,
  updates: Input[],
  optionNames: string[] = [],
) {
  const where = { organizationId, productId };
  const existing = await tx.productVariant.findMany({ where });
  const known = new Map(existing.map(v => [v.id, v]));
  const normalized = updates.map(v => {
    if (v.optionValues || !optionNames.length) return v;
    const old = v.id ? known.get(v.id) : undefined;
    const values = optionNames.length === 1 ? [v.label] :
      old && old.label === v.label ? old.optionValues : [];
    return { ...v, optionValues: values };
  });
  const byId = new Map(normalized.filter(v => v.id).map(v => [v.id, v]));
  const combined = [
    ...existing.filter(v => !byId.has(v.id)).map(v => ({ label: v.label,
      optionValues: optionNames.length ? effectiveOptions(optionNames, v.optionValues, v.label) : v.optionValues })),
    ...normalized,
  ];
  validateOptions(optionNames, combined);
  const changed = mergeVariants(existing, normalized);
  // Free the old names inside this transaction so two labels can trade places.
  const edited = changed.filter((v) => v.id);
  if (edited.length) {
    // The caller has checked membership and locked this product. Scope RLS to this transaction.
    await tx.$queryRaw`SELECT set_config('relay.edit_organization', ${organizationId}::uuid::text, true),
      set_config('relay.edit_product', ${productId}::uuid::text, true)`;
    const rows = JSON.stringify(edited);
    await tx.$executeRaw`UPDATE product_variants v SET label=gen_random_uuid()::text
      FROM jsonb_to_recordset(${rows}::jsonb) AS m(id uuid,label text)
      WHERE v.organization_id=${organizationId}::uuid AND v.product_id=${productId}::uuid
        AND v.id=m.id AND v.label<>m.label`;
    const count = await tx.$executeRaw`UPDATE product_variants v SET label=m.label,sku=m.sku,price=m.price,
      option_values=coalesce(m."optionValues",v.option_values)
      FROM jsonb_to_recordset(${rows}::jsonb) AS m(id uuid,label text,sku text,price numeric(20,6),"optionValues" text[])
      WHERE v.organization_id=${organizationId}::uuid AND v.product_id=${productId}::uuid AND v.id=m.id`;
    if (count !== edited.length)
      throw new CatalogError(409, 'REVISION_CONFLICT', 'Reload the product before editing.');
  }
  const additions = changed.filter((v) => !v.id).map(({ label, price, sku, optionValues }) =>
    ({ ...where, label, price, sku, ...(optionValues ? { optionValues } : {}) }));
  if (additions.length) await tx.productVariant.createMany({ data: additions });
}
