'use client';
import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { api } from '../lib/auth';

export function LiveStoreDialog({ org, shop, close, saved }: {
  org: string; shop: { domain: string; revision: number } | 'new'; close: () => void; saved: () => Promise<void>;
}) {
  const [mode, setMode] = useState<'manual' | 'client'>('manual');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const el = e.currentTarget, form = new FormData(el);
    const expiry = Date.parse(String(form.get('expiresAt') ?? ''));
    if (form.get('refreshToken') && !Number.isFinite(expiry)) {
      setError('Enter the access token expiry to enable renewal.');
      return;
    }
    const body = { domain: form.get('domain'), clientId: form.get('clientId'),
      clientSecret: form.get('clientSecret'), mode,
      ...(mode === 'manual' ? { token: form.get('token'),
        ...(form.get('refreshToken') ? { refreshToken: form.get('refreshToken'),
          expiresAt: new Date(expiry).toISOString() } : {}) } : {}),
      expectedRevision: shop === 'new' ? 0 : shop.revision };
    el.querySelectorAll<HTMLInputElement>('input[type=password]').forEach(input => { input.value = ''; });
    setBusy(true);
    setError('');
    try {
      await api('/organizations/' + org + '/live-stores/connect', { method: 'POST', body: JSON.stringify(body) });
      await saved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Connection failed. Re-enter your credentials to retry.');
    } finally { setBusy(false); }
  }
  return <div className="overlay"><div className="dialog shop-dialog" role="dialog" aria-modal="true" aria-labelledby="live-title">
    <button className="close" aria-label="Close dialog" disabled={busy} onClick={close}><X size={18} /></button>
    <div className="section-kicker">SHOPIFY · LIVE</div>
    <h2 id="live-title">{shop === 'new' ? 'Connect live store' : 'Reconnect live store'}</h2>
    <form onSubmit={submit}>
      <label>Shop domain<input name="domain" required autoFocus readOnly={shop !== 'new'}
        defaultValue={shop === 'new' ? '' : shop.domain} placeholder="your-store.myshopify.com" /></label>
      <label>Authorization method<select value={mode} onChange={e => setMode(e.target.value as 'manual' | 'client')}>
        <option value="manual">Existing offline access token</option>
        <option value="client">Owned app · renew automatically</option>
      </select></label>
      <label>Client ID<input name="clientId" required autoComplete="off" maxLength={256} /></label>
      <label>Client secret<input name="clientSecret" type="password" required minLength={8} autoComplete="new-password" /></label>
      {mode === 'manual' && <label>Offline Admin API access token
        <input name="token" type="password" required minLength={16} autoComplete="new-password" /></label>}
      {mode === 'manual' && <details><summary>Expiring token renewal (optional)</summary>
        <label>Refresh token<input name="refreshToken" type="password" minLength={16} autoComplete="new-password" /></label>
        <label>Access token expiry<input name="expiresAt" type="datetime-local" /></label>
      </details>}
      <p>{mode === 'manual'
        ? 'Use an offline token with product access. Expiring tokens require reconnection when they expire.'
        : 'Client credentials work for apps and stores in the same Shopify organization.'}
        {' '}Publishing to a channel also requires write_publications.</p>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Verifying…' : 'Verify and connect'}</button>
    </form>
  </div></div>;
}
