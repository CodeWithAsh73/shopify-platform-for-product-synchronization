'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { api } from '../lib/auth';
import { deliveryMessage } from '../lib/shopify-delivery';
import { ShopifyInventoryFields, inventoryPayload, type InventoryChoice } from './shopify-inventory-fields';

type Delivery = { state: string; result: string | null; revision: number; productGid: string | null };
export function ShopifyPublishDialog({ org, listingId, storeId, revision, title, domain, variants, close }: {
  org: string; listingId: string; storeId: string; revision: number; title: string; domain: string;
  variants: { id: string; label: string }[]; close: () => void;
}) {
  const root = '/organizations/' + org + '/shopify-publishing';
  const [channel, setChannel] = useState('');
  const [chooseChannel, setChooseChannel] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [inventory, setInventory] = useState<InventoryChoice | null>(null);
  const channels = useQuery({ queryKey: ['shopify-publications', org, storeId],
    queryFn: () => api<{ publications: { id: string; name: string }[] }>(root + '/stores/' + storeId + '/publications'),
    enabled: chooseChannel, retry: false });
  const status = useQuery({ queryKey: ['shopify-delivery', org, listingId],
    queryFn: () => api<{ delivery: Delivery | null }>(root + '/listings/' + listingId),
    enabled: submitted, refetchInterval: query => {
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
      await status.refetch();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not queue this listing.'); }
    finally { setBusy(false); }
  }
  return <div className="overlay"><div className="dialog shop-dialog" role="dialog" aria-modal="true" aria-labelledby="publish-title">
    <button className="close" aria-label="Close dialog" onClick={close}><X size={18} /></button>
    <div className="section-kicker">SHOPIFY · LIVE</div>
    <h2 id="publish-title">Send to Shopify</h2>
    <p><b>{title}</b> · {domain} · revision {revision}</p>
    {submitted ? <div role="status">
      <p>Delivery: {status.data?.delivery?.state ?? 'PENDING'}</p>
      {status.data?.delivery?.result && <p className={['BLOCKED', 'SUPERSEDED'].includes(status.data.delivery.state) ? 'warning' : undefined}>
        {deliveryMessage(status.data.delivery.result)}</p>}
      {status.isError && <p role="alert">Could not refresh delivery status.</p>}
      <button className="primary" onClick={close}>Close</button>
    </div> : <>
      <label><input type="radio" checked={!chooseChannel} onChange={() => { setChooseChannel(false); setConfirmed(false); }} />
        Save as Shopify draft</label>
      <label><input type="radio" checked={chooseChannel} onChange={() => { setChooseChannel(true); setConfirmed(false); }} />
        Publish to a channel</label>
      {chooseChannel && <>
        {channels.isPending ? <p>Loading channels…</p> : channels.isError
          ? <p role="alert">{channels.error.message}</p>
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
      <button className="primary" disabled={busy || inventoryPayload(inventory) === null || (chooseChannel && (!channel || !confirmed))}
        onClick={() => void send()}>{busy ? 'Queuing…' : chooseChannel ? 'Approve and publish' : 'Send draft'}</button>
    </>}
  </div></div>;
}
