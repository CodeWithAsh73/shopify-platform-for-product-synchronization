'use client';
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Package, Plus, X } from 'lucide-react';
import { api, type Organization } from '../lib/auth';

export type Product = {
  id: string; title: string; description: string; baseCurrency: string; revision: number;
  variants: { id: string; label: string; sku: string; price: string }[];
};
export function displayPrice(price: string | undefined) {
  return price?.includes('.') ? price.replace(/0+$/, '').replace(/\.$/, '') : price||'0';
}
type Row = {id?:string;label:string;sku:string;price:string};
type Save = {product?:Product; title:string;description:string;variants:Row[];key:string};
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
        method: 'PATCH', body: JSON.stringify({ title: input.title, description: input.description, variants:input.variants, expectedRevision: input.product.revision }),
      });
      return api(base, { method: 'POST', headers: { 'Idempotency-Key': input.key }, body: JSON.stringify({
        title: input.title, description: input.description, variants:input.variants,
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
  const [variants,setVariants]=useState<Row[]>(()=>product?.variants??[{label:'Default',sku:'',price:''}]);
  function edit(i:number,field:'label'|'sku'|'price',value:string){
    setVariants(rows=>rows.map((v,n)=>n===i?{...v,[field]:value}:v));
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit({ ...(product ? { product } : {}), title, description, variants, key });
  }
  return <><div className="section-kicker">MASTER PRODUCT</div><h2 id="product-title">{product ? 'Edit product' : 'Create product'}</h2>
    <form onSubmit={submit}><label>Title<input autoFocus required maxLength={200} value={title} onChange={e => setTitle(e.target.value)}/></label>
      <label>Description<textarea maxLength={10000} value={description} onChange={e => setDescription(e.target.value)}/></label>
      <div className="variant-heading"><strong>Variants · {variants.length}</strong>
        <button className="text-action" type="button" disabled={variants.length>=100||pending} onClick={()=>setVariants([...variants,{label:'',sku:'',price:''}])}><Plus size={15}/>Add variant</button></div>
      {variants.map((v,i)=><fieldset className="variant-row" key={v.id??i} aria-label={'Variant '+(i+1)}>
        <label>Variant name<input required maxLength={100} value={v.label} onChange={e=>edit(i,'label',e.target.value)}/></label>
        <label>SKU<input maxLength={100} value={v.sku} onChange={e=>edit(i,'sku',e.target.value)}/></label>
        <label>Base price ({currency})<input required inputMode="decimal" pattern="[0-9]{1,14}([.][0-9]{1,6})?" value={v.price} onChange={e=>edit(i,'price',e.target.value)}/></label>
        {!v.id&&variants.length>1&&<button type="button" aria-label={'Remove new variant '+(i+1)} onClick={()=>setVariants(variants.filter((_,n)=>i!==n))}><X size={17}/></button>}
      </fieldset>)}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={pending}>{pending ? 'Saving…' : 'Save product'}</button>
    </form></>;
}

