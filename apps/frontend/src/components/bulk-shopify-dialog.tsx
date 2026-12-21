'use client';
import { useEffect, useRef, useState } from 'react';
import { Store as StoreIcon, X } from 'lucide-react';
import { api } from '../lib/auth';
import { deliveryMessage } from '../lib/shopify-delivery';
import './bulk-shopify-dialog.css';

type Store = { id: string; domain: string; currency: string; status: string; simulation?: boolean };
type Listing = { id: string; storeId: string; title: string; desiredRevision: number; enabled: boolean;
  variants: { price: string | null; label: string }[] };
type Delivery = { publicationId: string | null; state: string; result: string | null } | null;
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
  const [draftPublished, setDraftPublished] = useState(false);
  const [prepared, setPrepared] = useState<Prepared[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [statusWarning, setStatusWarning] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!sent || !prepared) return;
    const pending = prepared.filter(row => row.listing && row.result && ['PENDING', 'LEASED', 'PROCESSING', 'RETRY'].includes(row.result));
    if (!pending.length) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const updates = await Promise.all(pending.map(async row => {
          const { delivery } = await api<{ delivery: Delivery }>(root + '/shopify-publishing/listings/' + row.listing!.id);
          return { id: row.listing!.id, result: delivery?.state ?? row.result,
            error: delivery?.state === 'BLOCKED' || delivery?.state === 'SUPERSEDED'
              ? deliveryMessage(delivery.result) : undefined };
        }));
        if (cancelled) return;
        setStatusWarning('');
        setPrepared(rows => rows?.map(row => {
          const update = updates.find(u => u.id === row.listing?.id);
          return update ? { ...row, ...(update.result ? { result: update.result } : {}),
            ...(update.error ? { error: update.error } : {}) } : row;
        }) ?? null);
      } catch {
        if (!cancelled) {
          setStatusWarning('Delivery status could not be refreshed. Reopen the listing to check it.');
          setPrepared(rows => rows ? [...rows] : rows);
        }
      }
    }, 4000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [sent, prepared, root]);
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
            if (!updatePublished && !draftPublished) throw Error('Previously published. Choose a delivery option for this store.');
            if (updatePublished) row.publicationId = delivery.publicationId;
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
  return <dialog ref={dialog} className="bulk-dialog" aria-labelledby="bulk-title" aria-describedby="bulk-subtitle"
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <header className="bulk-dialog-header">
      <div className="bulk-dialog-heading">
        <span className="bulk-dialog-icon"><StoreIcon size={21} aria-hidden="true" /></span>
        <div><div className="bulk-eyebrow">SHOPIFY STORES</div><h2 id="bulk-title">Create or update across stores</h2></div>
      </div>
      <button className="bulk-close" type="button" aria-label="Close dialog" disabled={busy} onClick={close}><X size={19} /></button>
    </header>
    <div className="bulk-dialog-body">
      <p id="bulk-subtitle" className="bulk-product">Product <strong>{title}</strong></p>
      {!prepared ? <>
        <section className="bulk-section" aria-labelledby="bulk-stores-title">
          <div className="bulk-section-heading">
            <div><h3 id="bulk-stores-title">Select stores</h3><p>Choose where to create or update this product.</p></div>
            <button className="bulk-link" type="button" disabled={busy || !live.length}
              onClick={() => setSelected(selected.length ? [] : live.slice(0, 50).map(s => s.id))}>
              {selected.length ? 'Clear' : 'Select all'}</button>
          </div>
          <div className="bulk-store-list">
            {live.map(s => <label className="bulk-store" data-selected={selected.includes(s.id)} key={s.id}>
              <input type="checkbox" checked={selected.includes(s.id)} disabled={busy || (selected.length >= 50 && !selected.includes(s.id))}
                onChange={e => setSelected(e.target.checked ? [...selected, s.id] : selected.filter(id => id !== s.id))} />
              <span className="bulk-store-name">{s.domain}</span><span className="bulk-currency">{s.currency}</span>
            </label>)}
            {!live.length && <p>No connected live stores.</p>}
          </div>
        </section>
        <section className="bulk-section" aria-labelledby="bulk-options-title">
          <h3 id="bulk-options-title">Delivery options</h3>
          <div className="bulk-options">
            <label><input type="checkbox" checked={applyPolicy} onChange={e => setApplyPolicy(e.target.checked)} />
              <span><strong>Apply saved pricing policies</strong><small>Use each store’s saved exchange rate and markup.</small></span></label>
            <label><input type="checkbox" checked={updatePublished} onChange={e => { setUpdatePublished(e.target.checked); if (e.target.checked) setDraftPublished(false); }} />
              <span><strong>Include previously published products</strong><small>Update products on their recorded Shopify channel.</small></span></label>
            <label><input type="checkbox" checked={draftPublished} onChange={e => { setDraftPublished(e.target.checked); if (e.target.checked) setUpdatePublished(false); }} />
              <span><strong>Send previously published products as drafts</strong><small>Recreate removed products as drafts. Active products require a channel update.</small></span></label>
          </div>
        </section>
        <p className="bulk-note">Preparing creates missing local listings. Approve regional copy first to include it in delivery.</p>
      </> : <>
        <section className="bulk-section" aria-labelledby="bulk-review-title">
          <h3 id="bulk-review-title">{sent ? 'Queue results' : 'Review destinations'}</h3>
          <p>Review titles and prices before sending. New products are sent as drafts.</p>
          <div className="bulk-store-list">
            {prepared.map(row => <article className="bulk-result" key={row.store.id}>
              <strong>{row.store.domain}</strong>
              {row.listing && <><p>{row.listing.title}</p><p>{row.store.currency} {row.listing.variants.map(v => v.price ?? 'Needs price').join(' / ')}</p></>}
              <small className={row.error ? 'bulk-error' : ''}>{row.error ?? (row.result ? deliveryMessage(row.result) : row.publicationId ? 'Update published product' : 'Send as draft')}</small>
            </article>)}
          </div>
        </section>
      </>}
      {error && <p className="bulk-error" role="alert">{error}</p>}
      {statusWarning && <p role="status">{statusWarning}</p>}
    </div>
    <footer className="bulk-dialog-footer">
      {!prepared ? <><span>{selected.length} selected</span>
        <button className="bulk-secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="primary" type="button" disabled={busy || !selected.length || selected.length > 50} onClick={() => void prepare()}>
          {busy ? 'Preparing…' : 'Prepare selected stores'}</button></>
        : sent ? <button className="primary" type="button" onClick={close}>Done</button>
        : <><button className="bulk-secondary" type="button" disabled={busy} onClick={() => setPrepared(null)}>Back</button>
          <button className="primary" type="button" disabled={busy || !prepared.some(r => !r.error && r.listing)} onClick={() => void send()}>
            {busy ? 'Queuing…' : 'Send ready stores to Shopify'}</button></>}
    </footer>
  </dialog>;
}
