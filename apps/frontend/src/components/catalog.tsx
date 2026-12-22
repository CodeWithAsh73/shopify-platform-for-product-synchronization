'use client';
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Package, Plus, X } from 'lucide-react';
import { api, type Organization } from '../lib/auth';
import { combinationKey, parseOptions, type OptionInput } from '../lib/variant-options';

export type Product = {
  id: string; title: string; description: string; baseCurrency: string; revision: number;
  optionNames?: string[];
  variants: { id: string; label: string; sku: string; price: string; optionValues?: string[] }[];
};
export function displayPrice(price: string | undefined) {
  return price?.includes('.') ? price.replace(/0+$/, '').replace(/\.$/, '') : price||'0';
}
type Row = {id?:string;label:string;sku:string;price:string;optionValues:string[];position?:number};
type Save = {product?:Product; title:string;description:string;optionNames:string[];variants:Row[];key:string};
export function Catalog({ organization, userId, onSetup,onListings }: { organization: Organization | undefined; userId: string | undefined; onSetup: () => void;onListings:(product:Product)=>void }) {
  const client = useQueryClient();
  const [cursor, setCursor] = useState<string | null>(null);
  const [history, setHistory] = useState<(string | null)[]>([]);
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const base = '/organizations/' + organization?.id + '/products';
  const query = useQuery({
    queryKey: ['catalog', userId, organization?.id, cursor],
    queryFn: () => api<{ products: Product[]; nextCursor: string | null }>(base + (cursor ? '?cursor=' + cursor : '')),
    enabled: !!organization && !!userId,
  });
  const canEdit = !!organization && organization.role !== 'VIEWER';
  const save = useMutation({
    mutationFn: async (input: Save) => {
      if (input.product) return api(base + '/' + input.product.id, {
        method: 'PATCH', body: JSON.stringify({ title: input.title, description: input.description, optionNames:input.optionNames, variants:input.variants, expectedRevision: input.product.revision }),
      });
      return api(base, { method: 'POST', headers: { 'Idempotency-Key': input.key }, body: JSON.stringify({
        title: input.title, description: input.description, optionNames:input.optionNames, variants:input.variants,
      }) });
    },
    onSuccess: async () => { setEditing(null); setCursor(null); setHistory([]); await client.invalidateQueries({ queryKey: ['catalog', userId, organization?.id] }); },
  });
  const archive = useMutation({
    mutationFn: (product: Product) => api(base + '/' + product.id + '/archive', {
      method: 'POST', body: JSON.stringify({ expectedRevision: product.revision }),
    }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['catalog', userId, organization?.id] }),
  });
  return <>
    <div className="page-heading"><div><div className="eyebrow"><span/> CENTRAL CATALOG</div><h1>Products</h1><p>Manage the master records for this workspace.</p></div>
      {canEdit && <button className="primary" onClick={() => { save.reset(); setEditing('new'); }}><Plus size={18}/> Create product</button>}</div>
    {!organization ? <section className="panel empty"><Package size={28}/><h2>Set up your workspace</h2><p>Sign in and create an organization to manage products.</p><button className="primary" onClick={onSetup}>Get started</button></section> :
    <section className="panel catalog-panel">
      <div className="panel-header"><div><div className="section-kicker">MASTER RECORDS</div><h2>Product catalog</h2></div><span className="panel-icon"><Package size={20}/></span></div>
      {query.isPending ? <p className="panel-description">Loading products…</p> : query.isError ? <p className="error" role="alert">{query.error.message}</p> :
        !query.data?.products.length ? <div className="empty"><Package size={28}/><h2>No products yet</h2><p>Create your first master product to begin the catalog.</p>{canEdit && <button className="primary" onClick={() => { save.reset(); setEditing('new'); }}><Plus size={17}/> Create product</button>}</div> :
        <div className="table-wrap"><table><thead><tr><th>Product</th><th>Variants</th><th>Base price</th><th>Revision</th><th>Actions</th></tr></thead><tbody>
          {query.data.products.map(product => <tr key={product.id}><td><strong>{product.title}</strong><small>{product.variants[0]?.sku || 'No SKU'}</small></td>
            <td>{product.variants.length}</td><td>{product.baseCurrency} {displayPrice(product.variants[0]?.price)}</td><td>v{product.revision}</td>
            <td><div className="row-actions"><button onClick={()=>onListings(product)}>Listings</button>{canEdit && <><button onClick={() => { save.reset(); setEditing(product); }}>Edit</button>
              <button onClick={() => { if (window.confirm('Archive this product?')) archive.mutate(product); }}>Archive</button></>}</div></td></tr>)}
        </tbody></table></div>}
      {archive.isError && <p className="error" role="alert">{archive.error.message}</p>}
      {(history.length > 0 || query.data?.nextCursor) && <div className="pagination">
        <button disabled={!history.length} onClick={() => { setCursor(history.at(-1) ?? null); setHistory(history.slice(0, -1)); }}><ArrowLeft size={15}/> Previous</button>
        <button disabled={!query.data?.nextCursor} onClick={() => { setHistory([...history, cursor]); setCursor(query.data?.nextCursor ?? null); }}>Next <ArrowRight size={15}/></button>
      </div>}
    </section>}
    {editing && <div className="overlay"><div className="dialog product-dialog" role="dialog" aria-modal="true" aria-labelledby="product-title" onKeyDown={e => { if (e.key === 'Escape'&&!save.isPending) setEditing(null); }}>
      <button className="close" aria-label="Close dialog" onClick={() => setEditing(null)}><X size={19}/></button>
      <ProductForm product={editing === 'new' ? undefined : editing} currency={organization?.baseCurrency ?? 'USD'}
        pending={save.isPending} error={save.error?.message} onSubmit={input => save.mutate(input)}/>
    </div></div>}
  </>;
}
function ProductForm({ product, currency, pending, error, onSubmit }: {
  product: Product | undefined; currency: string; pending: boolean; error: string | undefined;
  onSubmit: (input: Save) => void;
}) {
  const [key] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState(product?.title ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const initialNames = product?.optionNames?.length ? product.optionNames : ['Option'];
  const initialRows: Row[] = product?.variants.map(v => ({ ...v, optionValues: v.optionValues?.length ? v.optionValues : [v.label] })) ?? [];
  const [options, setOptions] = useState<OptionInput[]>(() => product ? initialNames.map((name, i) => ({
    name, values: [...new Set(initialRows.map(v => v.optionValues[i]).filter((v): v is string => !!v))].join(', '),
  })) : [{ name: 'Size', values: 'S, M, L' }]);
  const [variants,setVariants]=useState<Row[]>(initialRows);
  const [generated, setGenerated] = useState(product ? JSON.stringify(options) : '');
  const [optionError, setOptionError] = useState('');
  const [defaultPrice, setDefaultPrice] = useState('');
  const [replacements, setReplacements] = useState<Record<string, string>>({});
  const missingValues = options.flatMap((o, i) => {
    const current = new Set(o.values.split(',').map(v => v.trim()).filter(Boolean));
    return [...new Set(variants.map(v => v.optionValues[i]).filter((v): v is string => !!v))]
      .filter(v => !current.has(v)).map(value => ({ index: i, value, key: JSON.stringify([i, value]), choices: [...current] }));
  });
  function edit(i:number,field:'sku'|'price',value:string){
    setVariants(rows=>rows.map((v,n)=>n===i?{...v,[field]:value}:v));
  }
  function move(i: number, offset: number) {
    setVariants(rows => {
      const next = [...rows], target = i + offset;
      if (target < 0 || target >= next.length) return rows;
      [next[i], next[target]] = [next[target]!, next[i]!];
      return next as Row[];
    });
  }
  function generate() {
    try {
      const { combinations, values: optionChoices } = parseOptions(options);
      const keys = new Set(combinations.map(c => combinationKey(c.optionValues)));
      const existing = new Map<string, Row>();
      for (const row of variants) {
        // When adding an option, retain each existing ID on the first new value.
        const values = row.optionValues.map((value, i) => {
          if (optionChoices[i]?.includes(value)) return value;
          const replacement = replacements[JSON.stringify([i, value])];
          if (!replacement || !optionChoices[i]?.includes(replacement))
            throw Error('Choose a replacement for each removed value used by a saved variant.');
          return replacement;
        });
        for (let i = values.length; i < options.length; i++) {
          const first = optionChoices[i]?.[0];
          if (first) values.push(first);
        }
        const k = combinationKey(values);
        if (row.id && (!keys.has(k) || existing.has(k)))
          throw Error('Keep the values used by existing variants. Add new values to expand the combinations.');
        if (keys.has(k)) existing.set(k, { ...row, optionValues: values, label: values.join(' / ') });
      }
      setVariants(combinations.map(c => ({ ...c, sku: '', price: defaultPrice, ...existing.get(combinationKey(c.optionValues)) })));
      setGenerated(JSON.stringify(options));
      setReplacements({});
      setOptionError('');
    } catch (e) { setOptionError(e instanceof Error ? e.message : 'Check the options.'); }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (generated !== JSON.stringify(options) || !variants.length) {
      setOptionError('Generate the variants after changing options.');
      return;
    }
    onSubmit({ ...(product ? { product } : {}), title, description, optionNames: parseOptions(options).names,
      variants: variants.map((v, i) => ({ ...v, ...(product ? { position: i + 1 } : {}) })), key });
  }
  return <><div className="section-kicker">MASTER PRODUCT</div><h2 id="product-title">{product ? 'Edit product' : 'Create product'}</h2>
    <form onSubmit={submit}><label>Title<input autoFocus required maxLength={200} value={title} onChange={e => setTitle(e.target.value)}/></label>
      <label>Description<textarea maxLength={10000} value={description} onChange={e => setDescription(e.target.value)}/></label>
      <div className="variant-heading"><strong>Variant options</strong>
        <button className="text-action" type="button" disabled={options.length >= 3 || pending}
          onClick={() => setOptions([...options, { name: '', values: '' }])}><Plus size={15}/>Add option</button></div>
      {options.map((o, i) => <fieldset className="variant-row" key={i}>
        <label>Option name<input required maxLength={40} placeholder="Color" value={o.name}
          onChange={e => setOptions(options.map((v, n) => n === i ? { ...v, name: e.target.value } : v))}/></label>
        <label>Values (comma separated)<input required placeholder="Red, Black" value={o.values}
          onChange={e => setOptions(options.map((v, n) => n === i ? { ...v, values: e.target.value } : v))}/></label>
        {!product && options.length > 1 && <button type="button" aria-label={'Remove option '+(i+1)}
          onClick={() => setOptions(options.filter((_, n) => n !== i))}><X size={17}/></button>}
      </fieldset>)}
      {missingValues.map(m => <label key={m.key}>Replace {options[m.index]?.name} value “{m.value}”
        <select value={replacements[m.key] ?? ''} onChange={e => setReplacements({ ...replacements, [m.key]: e.target.value })}>
          <option value="">Choose replacement</option>
          {m.choices.map(value => <option key={value} value={value}>{value}</option>)}
        </select></label>)}
      <label>Default price for new variants ({currency})<input inputMode="decimal"
        pattern="[0-9]{1,14}([.][0-9]{1,6})?" value={defaultPrice} onChange={e => setDefaultPrice(e.target.value)}/></label>
      <button className="text-action" type="button" onClick={generate} disabled={pending}>Generate variants</button>
      {product && <p>Adding an option keeps existing variants on its first value. Previously delivered products may need Shopify option review.</p>}
      {optionError && <p className="error" role="alert">{optionError}</p>}
      <div className="variant-heading"><strong>Variants · {variants.length}</strong></div>
      <small>Variants are saved and sent to Shopify in this order. Use the arrows to move a variant.</small>
      {variants.map((v,i)=><fieldset className="variant-row" key={v.id??i} aria-label={'Variant '+(i+1)}>
        <strong>{v.label}</strong>
        <div className="draft-actions">
          <button type="button" aria-label={'Move '+v.label+' up'} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={15}/></button>
          <button type="button" aria-label={'Move '+v.label+' down'} disabled={i === variants.length - 1} onClick={() => move(i, 1)}><ArrowDown size={15}/></button>
        </div>
        <label>SKU<input maxLength={100} value={v.sku} onChange={e=>edit(i,'sku',e.target.value)}/></label>
        <label>Base price ({currency})<input required inputMode="decimal" pattern="[0-9]{1,14}([.][0-9]{1,6})?" value={v.price} onChange={e=>edit(i,'price',e.target.value)}/></label>
      </fieldset>)}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={pending}>{pending ? 'Saving…' : 'Save product'}</button>
    </form></>;
}

