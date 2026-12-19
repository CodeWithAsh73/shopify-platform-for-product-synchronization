'use client';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FlaskConical, Plus, RefreshCw, Store, X } from 'lucide-react';
import { api, type Organization } from '../lib/auth';
import { LiveStoreDialog } from './live-store-dialog';

type Mode = 'oauth' | 'legacy' | 'manual' | 'client';
type Shop = {
  id: string;
  domain: string;
  name: string;
  currency: string;
  mode: Mode;
  status: 'connected' | 'disconnected' | 'reconnect';
  verifiedAt: string;
  expiresAt: string | null;
  revision: number;
  scopes: string[];
  simulation?: boolean;
};
type Data = { simulation: boolean; configured: boolean; legacyAvailable: boolean; stores: Shop[]; liveConfigured?: boolean; publishingEnabled?: boolean };
const methods = {
  oauth: 'OAuth · Auto-refresh',
  legacy: 'OAuth · Non-expiring (legacy)',
  manual: 'Existing legacy token',
  client: 'Owned app · Auto-renew',
};
const path = (org: string) => '/organizations/' + org + '/stores';
export function useStores(org?: string, user?: string) {
  return useQuery({
    queryKey: ['stores', user, org],
    queryFn: async () => {
      const [sim, live] = await Promise.all([
        api<Data>(path(org!)),
        api<{ configured: boolean; publishingEnabled: boolean; stores: Shop[] }>('/organizations/' + org + '/live-stores'),
      ]);
      return { ...sim, liveConfigured: live.configured, publishingEnabled: live.publishingEnabled,
        stores: [...sim.stores.map(s => ({ ...s, simulation: sim.simulation })),
          ...live.stores.map(s => ({ ...s, simulation: false }))] };
    },
    enabled: !!org && !!user,
    retry: false,
    refetchInterval: 60000,
  });
}
export function Stores({
  organization,
  userId,
  onSetup,
  notice,
}: {
  organization: Organization | undefined;
  userId: string | undefined;
  onSetup: () => void;
  notice: string;
}) {
  const query = useStores(organization?.id, userId),
    client = useQueryClient();
  const [dialog, setDialog] = useState<Shop | 'new' | null>(null),
    [mode, setMode] = useState<Mode>('oauth');
  const [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [success, setSuccess] = useState(notice);
  const [liveDialog, setLiveDialog] = useState<Shop | 'new' | null>(null);
  const manage = organization && ['OWNER', 'ADMIN'].includes(organization.role);
  const { simulation = true, configured = false, stores = [] } = query.data ?? {};
  const root = path(organization?.id ?? '');
  const open = (shop: Shop | 'new') => {
    setError('');
    setSuccess('');
    setMode(
      shop === 'new' || shop.status === 'disconnected'
        ? 'oauth'
        : shop.mode === 'oauth' && !shop.expiresAt
          ? 'legacy'
          : shop.mode,
    );
    setDialog(shop);
  };
  async function run(action: () => Promise<string>) {
    setPending(true);
    setError('');
    setSuccess('');
    try {
      const message = await action();
      if (message) {
        setDialog(null);
        setSuccess(message);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check your connection and retry.');
    } finally {
      await client.invalidateQueries({ queryKey: ['stores', userId, organization?.id] });
      setPending(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const tokenInput = e.currentTarget.querySelector<HTMLInputElement>('input[type=password]');
    if (tokenInput) tokenInput.value = '';
    const details = {
      domain: form.get('domain'),
      expectedRevision: dialog && dialog !== 'new' ? dialog.revision : 0,
    };
    void run(async () => {
      if (mode === 'oauth' || mode === 'legacy') {
        const start = await api<{ state: string; url: string | null }>(root + '/connect/oauth', {
          method: 'POST',
          body: JSON.stringify({ ...details, legacy: mode === 'legacy' }),
        });
        if (start.url) {
          const target = new URL(start.url);
          if (target.protocol !== 'https:' || !target.hostname.endsWith('.myshopify.com'))
            throw Error('Invalid authorization link.');
          sessionStorage.setItem('shopify:' + start.state, organization!.id);
          window.location.assign(target.href);
          return '';
        }
        await api(root + '/connect/complete', { method: 'POST', body: JSON.stringify({ state: start.state }) });
      } else {
        const extra =
          mode === 'manual' ? (simulation ? { fixture: form.get('fixture') } : { token: form.get('token') }) : {};
        await api(root + '/connect/' + mode, { method: 'POST', body: JSON.stringify({ ...details, ...extra }) });
      }
      return simulation
        ? 'Simulation connected. No data was sent to Shopify.'
        : 'Authorization verified. Product publishing remains off.';
    });
  }
  function act(shop: Shop, action: 'disconnect' | 'verify') {
    if (
      action === 'disconnect' &&
      !window.confirm('Remove saved credentials for ' + shop.domain + '? You can reconnect later.')
    )
      return;
    void run(async () => {
      const shopRoot = shop.simulation ? root : '/organizations/' + organization!.id + '/live-stores';
      await api(shopRoot + '/' + shop.id + '/' + action, {
        method: 'POST',
        body: JSON.stringify({ expectedRevision: shop.revision }),
      });
      return action === 'disconnect'
        ? 'Disconnected. Saved credentials were cleared.'
        : 'Store identity and product permissions verified.';
    });
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <span /> SALES CHANNELS
          </div>
          <h1>Stores</h1>
          <p>Manage Shopify connections for {organization?.name ?? 'your workspace'}.</p>
        </div>
        <div className="row-actions">
        {manage && query.data?.liveConfigured && (
          <button className="primary" disabled={pending} onClick={() => setLiveDialog('new')}>
            <Plus size={17} /> Connect live store
          </button>
        )}
        {manage && configured && (
          <button className="primary" disabled={pending} onClick={() => open('new')}>
            <Plus size={17} />
            Connect store
          </button>
        )}
        </div>
      </div>
      {!organization ? (
        <section className="panel empty">
          <Store />
          <h2>Choose a workspace</h2>
          <button className="primary" onClick={onSetup}>
            Get started
          </button>
        </section>
      ) : query.isPending ? (
        <p>Loading stores…</p>
      ) : query.isError ? (
        <section className="panel">
          <p role="alert">Could not load store connections.</p>
          <button className="text-action" onClick={() => void query.refetch()}>
            Try again
          </button>
        </section>
      ) : (
        <section className="store-list">
          {simulation && (
            <div className="notice">
              <FlaskConical size={18} />
              <span>
                <b>Simulation mode</b>
                <br />
                Use a fictional shop domain. No real credentials or Shopify requests are needed.
              </span>
            </div>
          )}
          {!manage && <p>Only owners and admins can manage connections.</p>}
          {!configured && <p role="alert">Store authorization needs backend configuration.</p>}
          {success && (
            <p role="status" className="notice">
              <CheckCircle2 size={16} />
              {success}
            </p>
          )}
          {error && !dialog && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {!stores.length && (
            <div className="panel empty">
              <Store size={30} />
              <h2>No stores connected</h2>
              <p>
                Connect a store to verify its identity and permissions. Products stay in your catalog until
                assigned.
              </p>
            </div>
          )}
          {stores.map((s) => (
            <article key={s.id} className="panel shop-card">
              <div className="shop-summary">
                <div className="panel-icon">
                  <Store size={21} />
                </div>
                <div>
                  <h2>{s.name}</h2>
                  <small>{s.domain}</small>
                </div>
                <strong data-state={s.status}>
                  {s.status === 'connected'
                    ? s.simulation
                      ? 'Simulated'
                      : 'Connected'
                    : s.status === 'reconnect'
                      ? 'Reconnect required'
                      : 'Disconnected'}
                </strong>
              </div>
              <dl>
                {[
                  [
                    'Method',
                    s.status === 'disconnected'
                      ? 'Disconnected'
                      : methods[s.mode === 'oauth' && !s.expiresAt ? 'legacy' : s.mode],
                  ],
                  ['Currency', s.currency],
                  ['Last verified', new Date(s.verifiedAt).toLocaleString()],
                  [
                    'Access',
                    s.status !== 'connected'
                      ? 'Inactive'
                      : s.expiresAt
                        ? Date.parse(s.expiresAt) <= Date.now()
                          ? 'Verification needed'
                          : 'Expires ' + new Date(s.expiresAt).toLocaleString()
                        : s.mode === 'manual'
                          ? 'Expiry unknown'
                          : 'Non-expiring',
                  ],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <div className="shop-tools">
                <small>
                  {s.status === 'connected' ? 'Product access verified' : 'Access inactive'} · {s.simulation ? 'Simulation' : 'Live store'}
                </small>
                {manage && configured && (
                  <div className="row-actions">
                    {s.status === 'connected' && (
                      <button disabled={pending} onClick={() => act(s, 'verify')}>
                        <RefreshCw size={14} /> Verify
                      </button>
                    )}
                    <button disabled={pending} onClick={() => s.simulation ? open(s) : setLiveDialog(s)}>
                      Reconnect
                    </button>
                    {s.status !== 'disconnected' && (
                      <button disabled={pending} onClick={() => act(s, 'disconnect')}>
                        Disconnect
                      </button>
                    )}
                  </div>
                )}
              </div>
            </article>
          ))}
        </section>
      )}
      {dialog && (
        <div className="overlay">
          <div
            className="dialog shop-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shop-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !pending) setDialog(null);
            }}
          >
            <button className="close" aria-label="Close dialog" disabled={pending} onClick={() => setDialog(null)}>
              <X size={18} />
            </button>
            <div className="section-kicker">{simulation ? 'SIMULATION' : 'SHOPIFY'}</div>
            <h2 id="shop-title">{dialog === 'new' ? 'Connect a store' : 'Reconnect store'}</h2>
            <form onSubmit={submit}>
              <label>
                Shop domain
                <input
                  autoFocus
                  name="domain"
                  required
                  readOnly={dialog !== 'new'}
                  defaultValue={dialog === 'new' ? '' : dialog.domain}
                  placeholder="sample-store.myshopify.com"
                  maxLength={100}
                />
              </label>
              <label>
                Connection method
                <select
                  value={mode}
                  disabled={pending}
                  onChange={(e) => {
                    setMode(e.target.value as Mode);
                    setError('');
                  }}
                >
                  {Object.entries(methods)
                    .filter(([key]) => query.data?.legacyAvailable || !['legacy', 'manual'].includes(key))
                    .map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                </select>
              </label>
              {mode === 'manual' &&
                (simulation ? (
                  <label>
                    Test response
                    <select name="fixture">
                      <option value="valid">Valid authorization</option>
                      <option value="limited">Missing permission</option>
                      <option value="mismatch">Wrong store</option>
                      <option value="rejected">Revoked token</option>
                    </select>
                  </label>
                ) : (
                  <label>
                    Offline Admin API token
                    <input type="password" autoComplete="off" name="token" required minLength={16} />
                  </label>
                ))}
              <p>
                {mode === 'legacy'
                  ? 'Only for eligible older custom apps. This token stays valid until revoked or uninstalled.'
                  : mode === 'oauth'
                    ? simulation
                      ? 'Simulate authorization and check product access without leaving this workspace.'
                      : 'Continue to Shopify to grant product access.'
                    : mode === 'client'
                      ? 'For apps and stores owned by the same organization. Uses server-side credentials.'
                      : 'Existing tokens require manual reauthorization if they expire. Webhooks are disabled.'}
              </p>
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
              <button className="primary" disabled={pending}>
                {pending
                  ? 'Verifying…'
                  : simulation
                    ? 'Run simulation'
                    : mode === 'oauth' || mode === 'legacy'
                      ? 'Continue to Shopify'
                      : 'Verify connection'}
              </button>
            </form>
          </div>
        </div>
      )}
      {liveDialog && organization && (
        <LiveStoreDialog org={organization.id} shop={liveDialog} close={() => setLiveDialog(null)}
          saved={async () => {
            setLiveDialog(null);
            setSuccess('Live store connection verified.');
            await client.invalidateQueries({ queryKey: ['stores', userId, organization.id] });
          }} />
      )}
    </>
  );
}
