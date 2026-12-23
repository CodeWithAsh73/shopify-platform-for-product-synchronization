'use client';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Store, X } from 'lucide-react';
import { api } from '../lib/auth';
import { deliveryMessage } from '../lib/shopify-delivery';
import { ShopifyInventoryFields, inventoryPayload, type InventoryChoice } from './shopify-inventory-fields';
import './bulk-shopify-dialog.css';

type Delivery = { state: string; result: string | null; revision: number; productGid: string | null };
export function ShopifyPublishDialog({ org, listingId, storeId, revision, title, domain, variants, close }: {
  org: string; listingId: string; storeId: string; revision: number; title: string; domain: string;
  variants: { id: string; label: string }[]; close: () => void;
}) {
  const root = '/organizations/' + org + '/shopify-publishing';
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const [channel, setChannel] = useState('');
  const [chooseChannel, setChooseChannel] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [inventory, setInventory] = useState<InventoryChoice | null>(null);
  const channels = useQuery({ queryKey: ['shopify-publications', org, storeId],
    queryFn: () => api<{ publications: { id: string; name: string }[] }>(root + '/stores/' + storeId + '/publications'),
    enabled: chooseChannel && !submitted, retry: false, staleTime: 30_000 });
  const status = useQuery({ queryKey: ['shopify-delivery', org, listingId],
    queryFn: () => api<{ delivery: Delivery | null }>(root + '/listings/' + listingId),
    enabled: submitted, refetchOnWindowFocus: false, refetchInterval: query => {
      const state = query.state.data?.delivery?.state;
      return state && ['VERIFIED', 'BLOCKED', 'SUPERSEDED'].includes(state) ? false : 4000;
    } });
  async function send() {
    setBusy(true); setError('');
    try {
      const quantities = inventoryPayload(inventory);
      if (quantities === null) throw Error('Choose a location and enter at least one valid quantity.');
      await api(root + '/listings/' + listingId, { method: 'POST',
        body: JSON.stringify({ expectedRevision: revision, publicationId: chooseChannel ? channel : null, inventory: quantities }) });
      setSubmitted(true);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not queue this listing.'); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialogRef} className="bulk-dialog publish-dialog" aria-labelledby="publish-title"
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <header className="bulk-dialog-header">
      <div className="bulk-dialog-heading">
        <span className="bulk-dialog-icon"><Store size={20} aria-hidden="true" /></span>
        <h2 id="publish-title">Send to Shopify</h2>
      </div>
      <button className="bulk-close" aria-label="Close dialog" disabled={busy} onClick={close}><X size={18} /></button>
    </header>
    <div className="bulk-dialog-body">
    <div className="bulk-product"><strong>{title}</strong>{domain} · Revision {revision}</div>
    {submitted ? <div role="status">
      <p>Delivery: {status.data?.delivery?.state ?? 'PENDING'}</p>
      {status.data?.delivery?.result && <p className={['BLOCKED', 'SUPERSEDED'].includes(status.data.delivery.state) ? 'warning' : undefined}>
        {deliveryMessage(status.data.delivery.result)}</p>}
      {status.isError && <p role="alert">Could not refresh delivery status.</p>}
    </div> : <>
      <fieldset className="publish-options" disabled={busy}>
        <legend>Delivery method</legend>
        <div className="bulk-options">
          <label><input name="delivery-method" type="radio" checked={!chooseChannel} onChange={() => { setChooseChannel(false); setConfirmed(false); }} />
            Save as Shopify draft</label>
          <label><input name="delivery-method" type="radio" checked={chooseChannel} onChange={() => { setChooseChannel(true); setConfirmed(false); }} />
            Publish to a channel</label>
        </div>
      </fieldset>
      {chooseChannel && <>
        {channels.isPending ? <p>Loading channels…</p> : channels.isError
          ? <p role="alert" className="bulk-error">{channels.error.message}</p>
          : <label>Publication<select value={channel} onChange={e => { setChannel(e.target.value); setConfirmed(false); }}>
            <option value="">Choose a channel</option>
            {channels.data?.publications.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>}
        <p>Publishing activates the product. Existing channel settings may also make it visible elsewhere.</p>
        <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          I approve activating and publishing this product.</label>
      </>}
      <ShopifyInventoryFields org={org} storeId={storeId} variants={variants} value={inventory} onChange={setInventory} disabled={busy} />
      {error && <p role="alert" className="error">{error}</p>}
    </>}
    </div>
    <footer className="bulk-dialog-footer">
      <button className={submitted ? 'primary' : 'bulk-secondary'} disabled={busy} onClick={close}>
        {submitted ? 'Close' : 'Cancel'}
      </button>
      {!submitted && <button className="primary"
        disabled={busy || inventoryPayload(inventory) === null || (chooseChannel && (!channel || !confirmed || channels.isError))}
        onClick={() => void send()}>{busy ? 'Queuing…' : chooseChannel ? 'Approve and publish' : 'Send draft'}</button>}
    </footer>
  </dialog>;
}
