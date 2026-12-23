import type { Prisma } from '@relay/database';
import { CatalogError } from './catalog-error.js';
import { effectiveOptions, validateOptions } from './product-options.js';
type Input = { id?: string | undefined; label: string; sku: string; price: string; optionValues?: string[] | undefined; position?: number | undefined };
type Existing = { id: string; label: string; sku: string; price: { toFixed: (n: number) => string }; optionValues?: string[]; position?: number };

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
      (v.position !== undefined && old.position !== v.position) ||
      (v.optionValues !== undefined && JSON.stringify(old.optionValues ?? []) !== JSON.stringify(v.optionValues));
  });
}
export async function changeVariants(
  tx: Prisma.TransactionClient,
  organizationId: string,
  productId: string,
  updates: Input[],
  optionNames: string[] = [],
  retireVariantIds: string[] = [],
) {
  const where = { organizationId, productId };
  const active = await tx.productVariant.findMany({ where: { ...where, retiredLabel: null }, orderBy: [{ position: 'asc' }, { id: 'asc' }] });
  const retired = new Set(retireVariantIds);
  if (retired.size !== retireVariantIds.length || retireVariantIds.some(id => !active.some(v => v.id === id)))
    throw new CatalogError(422, 'INVALID_VARIANT_REMOVAL', 'Select active variants from this product to remove.');
  const existing = active.filter(v => !retired.has(v.id));
  if (!existing.length && !updates.length)
    throw new CatalogError(422, 'INVALID_VARIANTS', 'Keep at least one variant.');
  const known = new Map(existing.map(v => [v.id, v]));
  let nextPosition = Math.max(0, ...existing.map(v => v.position), ...updates.map(v => v.position ?? 0)) + 1;
  const normalized = updates.map(input => {
    const v = { ...input, position: input.position ?? (input.id ? known.get(input.id)?.position : nextPosition++) };
    if (v.optionValues || !optionNames.length) return v;
    const old = v.id ? known.get(v.id) : undefined;
    const values = optionNames.length === 1 ? [v.label] :
      old && old.label === v.label ? old.optionValues : [];
    return { ...v, optionValues: values };
  });
  const positions = [
    ...existing.filter(v => !normalized.some(n => n.id === v.id)).map(v => v.position),
    ...normalized.map(v => v.position),
  ];
  if (positions.some(p => p === undefined || p < 1 || p > 100) || new Set(positions).size !== positions.length)
    throw new CatalogError(422, 'INVALID_POSITIONS', 'Use a distinct position for each variant.');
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
  if (edited.length || retired.size) {
    // The caller has checked membership and locked this product. Scope RLS to this transaction.
    await tx.$queryRaw`SELECT set_config('relay.edit_organization', ${organizationId}::uuid::text, true),
      set_config('relay.edit_product', ${productId}::uuid::text, true)`;
  }
  if (retired.size) {
    const count = await tx.$executeRaw`UPDATE product_variants SET retired_label=label, label=gen_random_uuid()::text
      WHERE organization_id=${organizationId}::uuid AND product_id=${productId}::uuid AND retired_label IS NULL
      AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(retireVariantIds)}::jsonb))`;
    if (count !== retired.size)
      throw new CatalogError(409, 'REVISION_CONFLICT', 'Reload the product before editing.');
  }
  if (edited.length) {
    const rows = JSON.stringify(edited);
    await tx.$executeRaw`UPDATE product_variants v SET label=gen_random_uuid()::text
      FROM jsonb_to_recordset(${rows}::jsonb) AS m(id uuid,label text)
      WHERE v.organization_id=${organizationId}::uuid AND v.product_id=${productId}::uuid
        AND v.id=m.id AND v.label<>m.label`;
    const count = await tx.$executeRaw`UPDATE product_variants v SET label=m.label,sku=m.sku,price=m.price,
      option_values=coalesce(m."optionValues",v.option_values),position=coalesce(m.position,v.position)
      FROM jsonb_to_recordset(${rows}::jsonb) AS m(id uuid,label text,sku text,price numeric(20,6),"optionValues" text[],position integer)
      WHERE v.organization_id=${organizationId}::uuid AND v.product_id=${productId}::uuid AND v.id=m.id`;
    if (count !== edited.length)
      throw new CatalogError(409, 'REVISION_CONFLICT', 'Reload the product before editing.');
  }
  const additions = changed.filter((v) => !v.id).map(({ label, price, sku, optionValues, position }) =>
    ({ ...where, label, price, sku, position: position!, ...(optionValues ? { optionValues } : {}) }));
  if (additions.length) await tx.productVariant.createMany({ data: additions });
}
