import { z } from 'zod';
import type { ServerConfig } from '@relay/config';
import { fail, shopDomain } from './security.js';

const gid = z.string().regex(/^gid:\/\/shopify\/[A-Za-z]+\/\d+$/);
const remote = z.object({
  id: gid, status: z.string(), title: z.string(),
  metafield: z.object({ value: z.string() }).nullable(),
  options: z.array(z.object({ id: gid, name: z.string(), optionValues: z.array(z.object({ name: z.string() })) })),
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
const fields = `id status title options { id name optionValues { name } } metafield(namespace:"catalog_relay",key:"listing_id") { value }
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
  async function apply(d: LiveDraft, productGid: string | null, publicationId: string | null,
    known: Record<string,string>, beginCreate: () => Promise<void>) {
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
      if (p.options.length !== names.length || p.options.some((o, i) => o.name !== names[i]))
        fail(409, 'OPTION_STRUCTURE_CHANGED', 'The Shopify option structure changed. Review it before sending.');
      const mapped = new Map(p.variants.nodes.filter(v => v.metafield).map(v => [v.metafield!.value, v]));
      for (const [id, remoteId] of Object.entries(p.id === productGid ? known : {}))
        if (mapped.get(id)?.id !== remoteId) fail(409, 'VARIANT_MISSING', 'A mapped variant needs manual review.');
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
    let beforePublish = await lookup(d.id, p.id);
    if (!beforePublish || beforePublish.title !== d.title)
      fail(503, 'VERIFY_PENDING', 'Shopify changes need verification.');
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
      if (matches.length !== 1 || matches[0]?.sku !== v.sku || Number(matches[0]?.price) !== Number(v.price) ||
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
      if (matches.length !== 1 || !n || n.sku !== v.sku || Number(n.price) !== Number(v.price))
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
  return { publications, apply };
}
