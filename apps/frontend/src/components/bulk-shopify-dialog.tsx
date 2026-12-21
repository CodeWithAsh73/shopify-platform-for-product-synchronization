'use client';
import { useState } from 'react';
import { api } from '../lib/auth';

type Store = { id: string; domain: string; currency: string; status: string; simulation?: boolean };
type Listing = { id: string; storeId: string; title: string; desiredRevision: number; enabled: boolean;
  variants: { price: string | null; label: string }[] };
type Delivery = { publicationId: string | null; state: string } | null;
type Prepared = { store: Store; listing?: Listing; publicationId: string | null; error?: string; result?: string };

export function BulkShopifyDialog({ org, productId, revision, title, stores, close }: {
  org: string; productId: string; revision: number; title: string; stores: Store[]; close: () => void;
}) {
  const root = '/organizations/' + org;
  const product = root + '/products/' + productId;
  const live = stores.filter(s => s.simulation === false && s.status === 'connected');
  const [selected, setSelected] = useState<string[]>([]);
  const [applyPolicy, setApplyPolicy] = useState(true);
  const [updatePublished, setUpdatePublished] = useState(false);
  const [prepared, setPrepared] = useState<Prepared[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const message = (e: unknown) => e instanceof Error ? e.message : 'Request failed.';
  async function prepare() {
    setBusy(true); setError('');
    try {
      let current = await api<{ revision: number; listings: Listing[] }>(product + '/listings');
      if (current.revision !== revision) throw Error('The product changed. Reopen this dialog.');
      const missing = selected.filter(id => !current.listings.some(l => l.storeId === id));
      if (missing.length) await api(product + '/assign', { method: 'POST', body: JSON.stringify({ storeIds: missing, productRevision: revision }) });
      current = await api(product + '/listings');
      const settings = applyPolicy ? await api<{ stores: { id: string; version: number | null }[] }>(root + '/regional') : null;
      const results: Prepared[] = [];
      for (const store of live.filter(s => selected.includes(s.id))) {
        const row: Prepared = { store, publicationId: null };
        try {
          let l = current.listings.find(x => x.storeId === store.id);
          if (!l || !l.enabled) throw Error('Listing is missing or paused.');
          const path = '/products/' + productId + '/listings/' + l.id;
          if (applyPolicy) {
            const version = settings?.stores.find(s => s.id === store.id)?.version;
            if (version) {
              const result = await api<{ listing: Listing }>(root + '/regional' + path + '/pricing', {
                method: 'POST', body: JSON.stringify({ productRevision: revision, expectedRevision: l.desiredRevision, policyVersion: version }),
              });
              l = result.listing;
            }
          }
          row.listing = l;
          const { delivery } = await api<{ delivery: Delivery }>(root + '/shopify-publishing/listings/' + l.id);
          if (delivery?.publicationId) {
            if (!updatePublished) throw Error('Previously published. Enable updates to its existing channel.');
            row.publicationId = delivery.publicationId;
          }
          if (l.variants.some(v => v.price === null)) throw Error('Set local prices or a matching exchange-rate policy.');
        } catch (e) { row.error = message(e); }
        results.push(row);
      }
      setPrepared(results);
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  async function send() {
    if (!prepared) return;
    setBusy(true); setError('');
    const results: Prepared[] = [];
    for (const row of prepared) {
      if (row.error || !row.listing) { results.push(row); continue; }
      try {
        const r = await api<{ state: string }>(root + '/shopify-publishing/listings/' + row.listing.id, {
          method: 'POST', body: JSON.stringify({ expectedRevision: row.listing.desiredRevision, publicationId: row.publicationId }),
        });
        results.push({ ...row, result: r.state });
      } catch (e) { results.push({ ...row, error: message(e) }); }
    }
    setPrepared(results); setSent(true); setBusy(false);
  }
  return <div className="overlay"><div className="dialog shop-dialog" role="dialog" aria-modal="true" aria-labelledby="bulk-title">
    <h2 id="bulk-title">Create or update across stores</h2><p>{title}</p>
    {!prepared ? <>
      <p>Choose connected Shopify stores. Preparing creates missing local listings and preserves regional overrides.</p>
      <small>Approve regional copy first if you want it included in the Shopify delivery.</small>
      <button disabled={busy || !live.length} onClick={() => setSelected(selected.length ? [] : live.slice(0, 50).map(s => s.id))}>
        {selected.length ? 'Clear selection' : 'Select connected stores'}</button>
      {live.map(s => <label key={s.id}><input type="checkbox" checked={selected.includes(s.id)} disabled={busy}
        onChange={e => setSelected(e.target.checked ? [...selected, s.id] : selected.filter(id => id !== s.id))} /> {s.domain} · {s.currency}</label>)}
      {!live.length && <p>No connected live stores.</p>}
      <label><input type="checkbox" checked={applyPolicy} onChange={e => setApplyPolicy(e.target.checked)} /> Apply saved store pricing policies</label>
      <label><input type="checkbox" checked={updatePublished} onChange={e => setUpdatePublished(e.target.checked)} /> Include previously published products on their recorded channel</label>
      <button className="primary" disabled={busy || !selected.length || selected.length > 50} onClick={() => void prepare()}>{busy ? 'Preparing…' : 'Prepare selected stores'}</button>
    </> : <>
      <p>Review each destination. Sending creates Shopify drafts or updates mapped products. Previously published products retain the selected channel.</p>
      {prepared.map(row => <article key={row.store.id}><strong>{row.store.domain}</strong>
        <p>{row.listing?.title} · {row.store.currency} {row.listing?.variants.map(v => v.price ?? 'Needs price').join(' / ')}</p>
        <small>{row.error ?? row.result ?? (row.publicationId ? 'Update published product' : 'Send as draft')}</small></article>)}
      {!sent && <button className="primary" disabled={busy || !prepared.some(r => !r.error && r.listing)} onClick={() => void send()}>
        {busy ? 'Queuing…' : 'Send ready stores to Shopify'}</button>}
      {!sent && <button disabled={busy} onClick={() => setPrepared(null)}>Back</button>}
    </>}
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} onClick={close}>Close</button>
  </div></div>;
}
