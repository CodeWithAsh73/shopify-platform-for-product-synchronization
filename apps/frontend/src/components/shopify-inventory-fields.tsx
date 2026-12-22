'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/auth';
import './shopify-inventory-fields.css';

export type InventoryChoice = { locationId: string; quantities: Record<string, string> };
export function inventoryPayload(choice: InventoryChoice | null) {
  if (!choice) return undefined;
  const entries = Object.entries(choice.quantities).filter(([, value]) => value !== '');
  if (!choice.locationId || !entries.length || entries.some(([, value]) =>
    !/^\d+$/.test(value) || Number(value) > 1000000000)) return null;
  return { locationId: choice.locationId, quantities: entries.map(([variantId, value]) => ({ variantId, quantity: Number(value) })) };
}
export function ShopifyInventoryFields({ org, storeId, variants, value, onChange, disabled = false }: {
  org: string; storeId: string; variants: { id: string; label: string }[];
  value: InventoryChoice | null; onChange: (value: InventoryChoice | null) => void; disabled?: boolean;
}) {
  const locations = useQuery({
    queryKey: ['shopify-locations', org, storeId],
    queryFn: () => api<{ locations: { id: string; name: string }[] }>(
      '/organizations/' + org + '/shopify-publishing/stores/' + storeId + '/locations'),
    enabled: value !== null, retry: false,
  });
  return <fieldset className="shopify-inventory">
    <legend>Shopify inventory</legend>
    <label className="inventory-toggle"><input type="checkbox" disabled={disabled} checked={value !== null}
      onChange={e => onChange(e.target.checked ? { locationId: '', quantities: {} } : null)} />
      Set available quantities in Shopify</label>
    {value && <>
      <p className="warning">Entered quantities replace available stock at the selected location. Inventory tracking will be enabled for these variants.</p>
      {locations.isPending ? <p role="status">Loading locations…</p> : locations.isError
        ? <p role="alert">{locations.error.message}
          {/permission|scope|reconnect/i.test(locations.error.message) && ' Required scopes are write_inventory and read_locations.'}</p>
        : <label>Shopify location<select value={value.locationId} disabled={disabled}
          onChange={e => onChange({ ...value, locationId: e.target.value })}>
          <option value="">Choose location</option>
          {locations.data?.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select></label>}
      <div className="inventory-rows">{variants.map(v => <label key={v.id}>
        <span>{v.label}</span><input aria-label={'Available quantity for ' + v.label} type="number" min="0" max="1000000000"
          step="1" placeholder="Leave unchanged" disabled={disabled} value={value.quantities[v.id] ?? ''}
          onChange={e => onChange({ ...value, quantities: { ...value.quantities, [v.id]: e.target.value } })} />
      </label>)}</div>
    </>}
  </fieldset>;
}
