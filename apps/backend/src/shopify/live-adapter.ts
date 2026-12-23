import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { ServerConfig } from '@relay/config';
import { fail, shopDomain } from './security.js';
import { inventoryPlan, type InventoryPlan, type InventoryRequest } from './inventory.js';

const gid = z.string().regex(/^gid:\/\/shopify\/[A-Za-z]+\/\d+$/);
const remote = z.object({
  id: gid, status: z.string(), title: z.string(),
  metafield: z.object({ value: z.string() }).nullable(),
  options: z.array(z.object({ id: gid, name: z.string(), optionValues: z.array(z.object({ id: gid.optional(), name: z.string() })) })),
  variants: z.object({
    nodes: z.array(z.object({ id: gid, sku: z.string().nullable(), price: z.string(), position: z.number().optional(),
      selectedOptions: z.array(z.object({ name: z.string(), value: z.string() })),
      metafield: z.object({ value: z.string() }).nullable() })),
    pageInfo: z.object({ hasNextPage: z.boolean() }),
  }),
});
type Remote = z.infer<typeof remote>;
export type LiveVariant = { id: string; label: string; sku: string; price: string; optionValues?: string[] | undefined };
export type LiveDraft = { id: string; title: string; description: string; optionNames?: string[] | undefined; variants: LiveVariant[] };
const fields = `id status title options { id name optionValues { id name } } metafield(namespace:"catalog_relay",key:"listing_id") { value }
  variants(first:100) { nodes { id sku price position selectedOptions { name value } metafield(namespace:"catalog_relay",key:"variant_id") { value } }
    pageInfo { hasNextPage } }`;
const marker = (id: string) => 'catalog-relay-' + id;
const meta = (key: string, value: string) => ({ namespace: 'catalog_relay', key, type: 'single_line_text_field', value });
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/\n/g, '<br>');

export function liveAdapter(config: ServerConfig, domain: string, token: string) {
  const host = shopDomain(domain);
  async function call(query: string, variables: unknown): Promise<unknown> {
    const response = await fetch('https://' + host + '/admin/api/' + config.SHOPIFY_API_VERSION + '/graphql.json', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables }),
    }).catch(() => fail(503, 'SHOP_UNAVAILABLE', 'Shopify did not confirm the request.'));
    if (response.status === 401 || response.status === 403)
      fail(422, 'RECONNECT', 'Shopify rejected the store authorization.');
    if (!response.ok) fail(503, 'SHOP_UNAVAILABLE', 'Shopify did not confirm the request.');
    const body: unknown = await response.json().catch(() => null);
    if (!body || typeof body !== 'object' || !('data' in body) || 'errors' in body)
      fail(503, 'SHOP_UNAVAILABLE', 'Shopify did not confirm the request.');
    return body.data;
  }
  async function mutation(query: string, variables: unknown, name: string) {
    const data = await call(query, variables);
    const parsed = z.record(z.string(), z.unknown()).safeParse(data);
    const result = parsed.success && z.object({ userErrors: z.array(z.unknown()) }).passthrough().safeParse(parsed.data[name]);
    if (!result || !result.success || result.data.userErrors.length)
      fail(422, 'SHOPIFY_REJECTED', 'Shopify rejected the change. Review the listing and store permissions.');
  }
  async function lookup(id: string, productGid: string | null): Promise<Remote | null> {
    const data = productGid
      ? await call(`query Find($id:ID!) { product(id:$id) { ${fields} } }`, { id: productGid })
      : await call(`query Find($handle:String!) { productByIdentifier(identifier:{handle:$handle}) { ${fields} } }`,
        { handle: marker(id) });
    const parsed = z.object({ [productGid ? 'product' : 'productByIdentifier']: remote.nullable() }).safeParse(data);
    if (!parsed.success) fail(503, 'SHOP_UNAVAILABLE', 'Unable to verify Shopify product.');
    const p = parsed.data[productGid ? 'product' : 'productByIdentifier'] ?? null;
    if (p && (p.metafield?.value !== id || p.variants.pageInfo.hasNextPage))
      fail(409, 'IDENTITY_MISMATCH', 'The Shopify product needs manual review.');
    return p;
  }
  async function publications() {
    const data = await call('query { publications(first:100) { nodes { id name } pageInfo { hasNextPage } } }', {});
    const parsed = z.object({ publications: z.object({ nodes: z.array(z.object({ id: gid, name: z.string() })),
      pageInfo: z.object({ hasNextPage: z.boolean() }) }) }).safeParse(data);
    if (!parsed.success || parsed.data.publications.pageInfo.hasNextPage)
      fail(422, 'PUBLICATIONS_UNAVAILABLE', 'Unable to list all Shopify publications.');
    return parsed.data.publications.nodes;
  }
  async function locations() {
    const data = await call('query Locations { locations(first:100) { nodes { id name isActive } pageInfo { hasNextPage } } }', {});
    const parsed = z.object({ locations: z.object({ nodes: z.array(z.object({ id: gid, name: z.string(), isActive: z.boolean() })),
      pageInfo: z.object({ hasNextPage: z.boolean() }) }) }).safeParse(data);
    if (!parsed.success || parsed.data.locations.pageInfo.hasNextPage)
      fail(422, 'LOCATIONS_UNAVAILABLE', 'Unable to list all Shopify locations.');
    return parsed.data.locations.nodes.filter(l => l.isActive).map(({ id, name }) => ({ id, name }));
  }
  async function planInventory(request: InventoryRequest, variants: Record<string, string>): Promise<InventoryPlan> {
    if (!(await locations()).some(l => l.id === request.locationId))
      fail(422, 'LOCATION_MISMATCH', 'Choose an active location belonging to this store.');
    const ids = request.quantities.map(q => variants[q.variantId]);
    if (ids.some(id => !id) || new Set(ids).size !== ids.length)
      fail(409, 'VARIANT_MISSING', 'The inventory variant mapping needs review.');
    const data = await call(`query Inventory($ids:[ID!]!,$location:ID!) { nodes(ids:$ids) {
      ... on ProductVariant { id inventoryItem { id tracked inventoryLevel(locationId:$location) {
        quantities(names:["available"]) { name quantity } } } } } }`, { ids, location: request.locationId });
    const parsed = z.object({ nodes: z.array(z.object({ id: gid, inventoryItem: z.object({
      id: gid, tracked: z.boolean(), inventoryLevel: z.object({ quantities: z.array(z.object({
        name: z.string(), quantity: z.number().int(),
      })) }).nullable(),
    }) })) }).safeParse(data);
    if (!parsed.success) fail(503, 'INVENTORY_UNAVAILABLE', 'Unable to verify Shopify inventory.');
    return inventoryPlan.parse(request.quantities.map((q, i) => {
      const node = parsed.data.nodes.find(n => n.id === ids[i]);
      if (!node) fail(409, 'VARIANT_MISSING', 'The inventory variant mapping needs review.');
      const level = node.inventoryItem.inventoryLevel;
      const available = level?.quantities.find(v => v.name === 'available')?.quantity;
      if (level && available === undefined) fail(503, 'INVENTORY_UNAVAILABLE', 'Unable to verify available inventory.');
      return { variantId: q.variantId, itemId: node.inventoryItem.id, quantity: q.quantity,
        expected: available ?? 0, activate: !level, track: !node.inventoryItem.tracked };
    }));
  }
  async function applyInventory(request: InventoryRequest, plan: InventoryPlan, variants: Record<string, string>) {
    // Recheck item identities before replaying a persisted plan.
    const ids = plan.map(p => variants[p.variantId]);
    if (ids.some(id => !id)) fail(409, 'VARIANT_MISSING', 'The inventory variant mapping needs review.');
    const data = await call(`query Items($ids:[ID!]!) { nodes(ids:$ids) { ... on ProductVariant { id inventoryItem { id } } } }`, { ids });
    const parsed = z.object({ nodes: z.array(z.object({ id: gid, inventoryItem: z.object({ id: gid }) })) }).safeParse(data);
    if (!parsed.success || plan.some((p, i) => !parsed.data.nodes.some(n => n.id === ids[i] && n.inventoryItem.id === p.itemId)))
      fail(409, 'VARIANT_MISSING', 'The inventory item mapping changed. Review the delivery.');
    const key = (part: string) => createHash('sha256').update(request.operationId + ':' + part).digest('hex');
    for (let i = 0; i < plan.length; i += 5) {
      await Promise.all(plan.slice(i, i + 5).map(async p => {
        if (p.track) await mutation(`mutation Track($id:ID!,$input:InventoryItemInput!) {
          inventoryItemUpdate(id:$id,input:$input) { userErrors { field message } } }`,
          { id: p.itemId, input: { tracked: true } }, 'inventoryItemUpdate');
        if (p.activate) await mutation(`mutation Activate($id:ID!,$location:ID!,$key:String!) {
          inventoryActivate(inventoryItemId:$id,locationId:$location,available:0) @idempotent(key:$key) {
            userErrors { field message } } }`, { id: p.itemId, location: request.locationId, key: key('activate:' + p.itemId) }, 'inventoryActivate');
      }));
    }
    const result = await call(`mutation Set($input:InventorySetQuantitiesInput!,$key:String!) {
      inventorySetQuantities(input:$input) @idempotent(key:$key) { userErrors { code field message } } }`,
      { key: key('set'), input: { name: 'available', reason: 'correction', quantities: plan.map(p => ({
        inventoryItemId: p.itemId, locationId: request.locationId, quantity: p.quantity, changeFromQuantity: p.expected,
      })) } });
    const check = z.object({ inventorySetQuantities: z.object({ userErrors: z.array(z.object({ code: z.string().nullable().optional() })) }) }).safeParse(result);
    if (!check.success) fail(503, 'INVENTORY_UNAVAILABLE', 'Shopify did not confirm inventory.');
    if (check.data.inventorySetQuantities.userErrors.length)
      fail(409, 'INVENTORY_CONFLICT', 'Inventory changed or Shopify rejected the quantities. Review stock before sending again.');
  }
  async function apply(d: LiveDraft, productGid: string | null, publicationId: string | null,
    known: Record<string,string>, beginCreate: () => Promise<void>,
    retired: ReadonlySet<string> = new Set(), previousNames?: string[]) {
    const names = d.optionNames?.length ? d.optionNames : ['Option'];
    const values = (v: LiveVariant) => v.optionValues?.length ? v.optionValues : [v.label];
    if (names.length > 3 || new Set(names).size !== names.length ||
      d.variants.some(v => values(v).length !== names.length))
      fail(422, 'INVALID_OPTIONS', 'Review the variant options before sending.');
    const optionValues = names.map((name, i) => [...new Set(d.variants.map(v => values(v)[i]!))]);
    const selection = (v: LiveVariant) => names.map((optionName, i) => ({ optionName, name: values(v)[i]! }));
    let p = await lookup(d.id, productGid);
    // A deleted Shopify ID can be stale. Check the stable listing handle before
    // creating anything, including after an interrupted replacement attempt.
    if (productGid && !p) {
      p = await lookup(d.id, null);
      // A replacement must remain a draft, even if the old product was published.
      publicationId = null;
    }
    if (publicationId && !(await publications()).some(p => p.id === publicationId))
      fail(422, 'PUBLICATION_MISMATCH', 'Choose a publication belonging to this store.');
    if (p && !publicationId && p.status !== 'DRAFT')
      fail(409, 'ACTIVE_PRODUCT', 'Choose a publication to update an active product.');
    let replacedOptions = false;
    if (!p) {
      await beginCreate();
      await mutation(`mutation Create($input:ProductSetInput!) { productSet(input:$input,synchronous:true) {
        product { id } userErrors { field message } } }`, { input: {
        title: d.title, descriptionHtml: escapeHtml(d.description), status: 'DRAFT', handle: marker(d.id),
        metafields: [meta('listing_id', d.id)],
        productOptions: names.map((name, i) => ({ name, position: i + 1, values: optionValues[i]!.map(value => ({ name: value })) })),
        variants: d.variants.map(v => ({ optionValues: selection(v),
          price: v.price, sku: v.sku, metafields: [meta('variant_id', v.id)] })),
      } }, 'productSet');
      p = await lookup(d.id, null);
      if (!p) fail(503, 'SHOP_UNAVAILABLE', 'The create needs reconciliation.');
    } else {
      const desired = new Set(d.variants.map(v => v.id));
      const mapped = new Map(p.variants.nodes.filter(v => v.metafield).map(v => [v.metafield!.value, v]));
      const prior = p.id === productGid ? known : {};
      for (const [id, remoteId] of Object.entries(prior)) {
        if (retired.has(id) && !desired.has(id) && !mapped.has(id)) continue;
        if (mapped.get(id)?.id !== remoteId) fail(409, 'VARIANT_MISSING', 'A mapped variant needs manual review.');
      }
      const structureChanged = p.options.length !== names.length || p.options.some((o, i) => o.name !== names[i]);
      if (structureChanged && (!previousNames || previousNames.length !== p.options.length ||
        p.options.some((option, i) => option.name !== previousNames[i])))
        fail(409, 'OPTION_STRUCTURE_CHANGED', 'The Shopify options differ from the last delivered listing. Review them before sending.');
      const hasRetiredVariants = p.variants.nodes.some(v => v.metafield && retired.has(v.metafield.value));
      const hasRetiredMapping = Object.keys(prior).some(id => retired.has(id));
      const hasExtraValues = p.options.some((option, index) =>
        option.optionValues.some(value => !optionValues[index]?.includes(value.name)));
      replacedOptions = structureChanged || hasRetiredVariants || (hasRetiredMapping && hasExtraValues);
      if (replacedOptions) {
        if (mapped.size !== p.variants.nodes.length || p.variants.nodes.some(node => {
          const id = node.metafield?.value;
          return !id || (!desired.has(id) && (!retired.has(id) || prior[id] !== node.id));
        })) fail(409, 'UNMANAGED_VARIANTS', 'Review the unmanaged Shopify variants before replacing options.');
        await mutation(`mutation SetOptions($identifier:ProductSetIdentifiers!,$input:ProductSetInput!) {
          productSet(identifier:$identifier,input:$input,synchronous:true) { product { id } userErrors { field message } }
        }`, { identifier: { id: p.id }, input: {
          title: d.title, descriptionHtml: escapeHtml(d.description),
          productOptions: names.map((name, i) => {
            const option = p!.options.find(o => o.name === name);
            return { id: option?.id, name, position: i + 1, values: optionValues[i]!.map(value =>
              ({ id: option?.optionValues.find(existing => existing.name === value)?.id, name: value })) };
          }),
          variants: d.variants.map((v, i) => ({
            id: mapped.get(v.id)?.id, position: i + 1, optionValues: selection(v),
            price: v.price, sku: v.sku,
            ...(mapped.has(v.id) ? {} : { metafields: [meta('variant_id', v.id)] }),
          })),
        } }, 'productSet');
      } else {
      // Add option values without generating or deleting Shopify variants.
      for (const [i, option] of p.options.entries()) {
        const present = new Set(option.optionValues.map(v => v.name));
        const additions = optionValues[i]!.filter(value => !present.has(value)).map(name => ({ name }));
        if (additions.length) await mutation(`mutation Options($id:ID!,$option:OptionUpdateInput!,$values:[OptionValueCreateInput!]) {
          productOptionUpdate(productId:$id,option:$option,optionValuesToAdd:$values,variantStrategy:LEAVE_AS_IS) {
            userErrors { field message } } }`,
          { id: p.id, option: { id: option.id }, values: additions }, 'productOptionUpdate');
      }
      await mutation(`mutation Update($product:ProductUpdateInput!) { productUpdate(product:$product) {
        product { id } userErrors { field message } } }`,
        { product: { id: p.id, title: d.title, descriptionHtml: escapeHtml(d.description) } }, 'productUpdate');
      const updates = d.variants.filter(v => mapped.has(v.id)).map(v => ({
        id: mapped.get(v.id)!.id, price: v.price, inventoryItem: { sku: v.sku },
        optionValues: selection(v),
      }));
      if (updates.length) await mutation(`mutation Update($id:ID!,$variants:[ProductVariantsBulkInput!]!) {
        productVariantsBulkUpdate(productId:$id,variants:$variants) { userErrors { field message } } }`,
        { id: p.id, variants: updates }, 'productVariantsBulkUpdate');
      const additions = d.variants.filter(v => !mapped.has(v.id)).map(v => ({
        price: v.price, inventoryItem: { sku: v.sku }, optionValues: selection(v),
        metafields: [meta('variant_id', v.id)],
      }));
      if (additions.length) await mutation(`mutation Add($id:ID!,$variants:[ProductVariantsBulkInput!]!) {
        productVariantsBulkCreate(productId:$id,variants:$variants) { userErrors { field message } } }`,
        { id: p.id, variants: additions }, 'productVariantsBulkCreate');
      }
    }
    let beforePublish = await lookup(d.id, p.id);
    if (!beforePublish || beforePublish.title !== d.title)
      fail(503, 'VERIFY_PENDING', 'Shopify changes need verification.');
    if (replacedOptions && (beforePublish.variants.nodes.length !== d.variants.length ||
      beforePublish.options.length !== names.length || beforePublish.options.some((option, i) =>
        option.name !== names[i] || option.optionValues.length !== optionValues[i]!.length ||
        option.optionValues.some(value => !optionValues[i]!.includes(value.name)))))
      fail(503, 'VERIFY_PENDING', 'Shopify option removal needs verification.');
    const desiredIds = d.variants.map(v => beforePublish!.variants.nodes.find(n => n.metafield?.value === v.id)?.id);
    if (desiredIds.some(id => !id)) fail(503, 'VERIFY_PENDING', 'Shopify variants need verification.');
    const currentIds = beforePublish.variants.nodes.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map(n => n.id);
    const optionsChanged = beforePublish.options.some((o, i) =>
      optionValues[i]!.some((value, n) => o.optionValues[n]?.name !== value));
    const variantsChanged = desiredIds.some((id, i) => currentIds[i] !== id);
    if ((optionsChanged || variantsChanged) && currentIds.length !== desiredIds.length)
      fail(409, 'UNMANAGED_VARIANTS', 'Review Shopify variant order because this product has unmanaged variants.');
    if (optionsChanged) {
      const options = beforePublish.options.map((o, i) => ({
        id: o.id,
        values: [...optionValues[i]!, ...o.optionValues.map(v => v.name).filter(v => !optionValues[i]!.includes(v))]
          .map(name => ({ name })),
      }));
      await mutation(`mutation ReorderOptions($id:ID!,$options:[OptionReorderInput!]!) {
        productOptionsReorder(productId:$id,options:$options) { userErrors { field message } } }`,
        { id: p.id, options }, 'productOptionsReorder');
      beforePublish = await lookup(d.id, p.id);
      if (!beforePublish) fail(503, 'VERIFY_PENDING', 'Shopify options need verification.');
    }
    const orderedIds = beforePublish.variants.nodes.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map(n => n.id);
    if (desiredIds.some((id, i) => orderedIds[i] !== id)) {
      await mutation(`mutation ReorderVariants($id:ID!,$positions:[ProductVariantPositionInput!]!) {
        productVariantsBulkReorder(productId:$id,positions:$positions) { userErrors { field message } } }`,
        { id: p.id, positions: desiredIds.map((id, i) => ({ id, position: i + 1 })) }, 'productVariantsBulkReorder');
      beforePublish = await lookup(d.id, p.id);
      if (!beforePublish || desiredIds.some((id, i) => beforePublish!.variants.nodes
        .slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[i]?.id !== id))
        fail(503, 'VERIFY_PENDING', 'Shopify variant order needs verification.');
    }
    for (const v of d.variants) {
      const matches = beforePublish.variants.nodes.filter(n => n.metafield?.value === v.id);
      if (matches.length !== 1 || (matches[0]?.sku ?? '') !== v.sku || Number(matches[0]?.price) !== Number(v.price) ||
        !selection(v).every(s => matches[0]?.selectedOptions.some(o => o.name === s.optionName && o.value === s.name)))
        fail(503, 'VERIFY_PENDING', 'Shopify variants need verification.');
    }
    if (publicationId) {
      await mutation(`mutation Activate($product:ProductUpdateInput!) { productUpdate(product:$product) {
        userErrors { field message } } }`, { product: { id: p.id, status: 'ACTIVE' } }, 'productUpdate');
      await mutation(`mutation Publish($id:ID!,$input:[PublicationInput!]!) { publishablePublish(id:$id,input:$input) {
        userErrors { field message } } }`, { id: p.id, input: [{ publicationId }] }, 'publishablePublish');
    }
    const verified = await lookup(d.id, p.id);
    if (!verified || verified.title !== d.title || verified.status !== (publicationId ? 'ACTIVE' : 'DRAFT'))
      fail(503, 'VERIFY_PENDING', 'Shopify changes need verification.');
    const map: Record<string,string> = {};
    for (const v of d.variants) {
      const matches = verified.variants.nodes.filter(n => n.metafield?.value === v.id);
      const n = matches[0];
      if (matches.length !== 1 || !n || (n.sku ?? '') !== v.sku || Number(n.price) !== Number(v.price))
        fail(503, 'VERIFY_PENDING', 'Shopify variants need verification.');
      map[v.id] = n.id;
    }
    if (publicationId) {
      const data = await call('query Verify($id:ID!,$publication:ID!) { product(id:$id) { publishedOnPublication(publicationId:$publication) } }',
        { id: p.id, publication: publicationId });
      const check = z.object({ product: z.object({ publishedOnPublication: z.literal(true) }) }).safeParse(data);
      if (!check.success) fail(503, 'VERIFY_PENDING', 'Publication needs verification.');
    }
    return { productGid: verified.id, variantMap: map, publicationId };
  }
  return { publications, locations, planInventory, applyInventory, apply };
}
