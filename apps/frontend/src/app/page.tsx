'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Activity, ArrowRight, Boxes, Building2, ChevronDown, CircleHelp, CircleUserRound, ClipboardList, Globe2, LayoutDashboard, Layers3, LogOut, Package, Plus, Settings2, ShieldCheck, Store, X } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { api, apiBase, supabase, type Organization } from '../lib/auth';
import { Catalog,type Product } from '../components/catalog';
import { Sync } from '../components/sync';
import { Regional } from '../components/regional';
import { Listings } from '../components/listings';
import { Stores, useStores } from '../components/stores';

type View = 'overview' | 'workspace' | 'catalog' | 'stores' | 'listings' | 'sync' | 'regional';

export default function Home() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [selected, setSelected] = useState('');
  const [view, setView] = useState<View>('overview');
  const [regional,setRegional]=useState<{org:string;product:Product}|null>(null);
  const [dialog, setDialog] = useState<'auth' | 'workspace' | null>(null);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!supabase) { setAuthReady(true); return; }
    void supabase.auth.getSession().then(({ data }) => { setSession(data.session); setAuthReady(true); });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next); setAuthReady(true);
      if (!next) { setSelected(''); setRegional(null); queryClient.clear(); }
    });
    return () => data.subscription.unsubscribe();
  }, [queryClient]);
  const orgs = useQuery({
    queryKey: ['organizations', session?.user.id],
    queryFn: () => api<{ organizations: Organization[] }>('/organizations'),
    enabled: !!session,
  });
  const organizations = orgs.data?.organizations ?? [];
  const current = organizations.find(o => o.id === selected) ?? organizations[0];
  const connections = useStores(current?.id, session?.user.id);
  const [storeNotice, setStoreNotice] = useState('');
  useEffect(() => {
    if (!session || !orgs.isSuccess) return;
    const state = /^#shopify=([a-f0-9]{64})$/.exec(location.hash)?.[1];
    if (!state) return;
    history.replaceState(null, '', location.pathname);
    const org = sessionStorage.getItem('shopify:' + state);
    sessionStorage.removeItem('shopify:' + state);
    if (!org || !orgs.data.organizations.some(o => o.id === org)) {
      setStoreNotice('Authorization could not be matched to this workspace. Start again.');
      setView('stores');
      return;
    }
    setSelected(org);
    void api('/organizations/' + org + '/stores/connect/complete', { method:'POST', body:JSON.stringify({state}) })
      .then(() => {
        setStoreNotice('Shopify authorization verified. Publishing remains off.');
        return queryClient.invalidateQueries({ queryKey: ['stores', session.user.id, org] });
      }).catch(() => setStoreNotice('Authorization failed. Start again.'))
      .finally(() => setView('stores'));
  }, [session, orgs.isSuccess, orgs.data, queryClient]);
  const detail = useQuery({
    queryKey: ['organization', session?.user.id, current?.id],
    queryFn: () => api<{ organization: Organization }>('/organizations/' + current!.id),
    enabled: !!session && !!current,
  });
  const health = useQuery({
    queryKey: ['api-health'],
    queryFn: async () => { const r = await fetch(apiBase.replace(/\/api\/v1\/?$/, '') + '/health/live'); if (!r.ok) throw new Error('Unavailable'); return true; },
    retry: false, refetchInterval: 30000,
  });
  const createOrg = useMutation({
    mutationFn: (name: string) => api<{ organization: Organization }>('/organizations', { method: 'POST', body: JSON.stringify({ name }) }),
    onSuccess: async ({ organization }) => {
      await queryClient.invalidateQueries({ queryKey: ['organizations'] });
      setSelected(organization.id); setDialog(null); setView('overview');
    },
  });
  const signOut = async () => { await supabase?.auth.signOut(); setView('overview'); };
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark"><Boxes size={23} strokeWidth={2.2}/></span><span>Catalog Relay<small>COMMERCE WORKSPACE</small></span></div>
      <div className="side-label">WORKSPACE</div>
      <div className="workspace-switch">
        <span className="workspace-icon"><Building2 size={19}/></span>
        <div className="switch-text"><strong>{current?.name ?? 'Your workspace'}</strong><small>{current ? current.role.toLowerCase() : 'Not selected'}</small></div>
        {organizations.length > 0 && <ChevronDown size={15}/>}
        {organizations.length > 0 && <select aria-label="Select workspace" value={current?.id ?? ''} onChange={e => setSelected(e.target.value)}>
          {organizations.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>}
      </div>
      <div className="side-label nav-label">NAVIGATION</div>
      <nav aria-label="Main navigation">
        <button className={'nav-item ' + (view === 'overview' ? 'active' : '')} onClick={() => setView('overview')}><LayoutDashboard size={19}/> Overview</button>
        <button className={'nav-item ' + (view === 'catalog' ? 'active' : '')} onClick={() => setView('catalog')}><Package size={19}/> Catalog</button>
        <button className={'nav-item ' + (view === 'stores' ? 'active' : '')} onClick={() => {setStoreNotice('');setView('stores')}}><Store size={19}/> Stores</button>
        <button className={'nav-item ' + (view === 'listings' ? 'active' : '')} onClick={() => { setRegional(null);setView('listings'); }}><Layers3 size={19}/> Regional listings</button>
        <button className={'nav-item ' + (view === 'sync' ? 'active' : '')} onClick={() => setView('sync')}><Activity size={19}/> Synchronization</button>
        <button className={'nav-item ' + (view === 'regional' ? 'active' : '')} onClick={() => setView('regional')}><Globe2 size={19}/> Pricing and localization</button>
        <button className={'nav-item ' + (view === 'workspace' ? 'active' : '')} onClick={() => setView('workspace')}><Settings2 size={19}/> Workspace settings</button>
      </nav>
      <div className="side-footer"><span className="footer-icon"><ShieldCheck size={19}/></span><div>Tenant isolation<small>Workspace security</small></div></div>
    </aside>
    <main className="main">
      <header className="topbar"><div className="breadcrumb"><span>Workspace</span><span className="slash">/</span><strong>{view === 'overview' ? 'Overview' : view === 'catalog' ? 'Catalog' : view === 'stores' ? 'Stores' : view==='listings'?'Regional listings':view==='sync'?'Synchronization':view==='regional'?'Pricing and localization':'Settings'}</strong></div>
        <div className="top-actions"><span className={'connection ' + (health.isSuccess ? 'online' : '')}><i/>{health.isSuccess ? 'API online' : health.isPending ? 'Checking API' : 'API offline'}</span>
          {session ? <button className="account" onClick={() => void signOut()} title="Sign out"><LogOut size={17}/> Sign out</button>
            : <button className="account" onClick={() => setDialog('auth')}><CircleUserRound size={18}/> Sign in</button>}</div>
      </header>
      <div className="content">
        {view === 'overview' ? <>
          <div className="page-heading"><div><div className="eyebrow"><span/> CENTRALIZED PIM</div><h1>Workspace overview</h1><p>Manage your product information and regional storefronts in one place.</p></div>
            <button className="primary" onClick={() => setDialog(session ? 'workspace' : 'auth')}><Plus size={18}/>{session ? 'Create workspace' : 'Get started'}</button></div>
          <div className="metric-grid">
            <Metric icon={Building2} label="Workspaces" value={session && orgs.isSuccess ? String(organizations.length) : '—'} caption="Your organizations"/>
            <Metric icon={CircleUserRound} label="Workspace members" value={detail.data?.organization._count?.members?.toString() ?? '—'} caption="Selected workspace"/>
            <Metric icon={Globe2} label="Base currency" value={current?.baseCurrency ?? '—'} caption="Workspace default"/>
            <Metric icon={ShieldCheck} label="Access role" value={current?.role.toLowerCase() ?? '—'} caption="Current membership"/>
          </div>
          {orgs.isError && <div className="error" role="alert">{orgs.error.message}</div>}
          <div className="panel-grid">
            <section className="panel setup"><div className="panel-header"><div><div className="section-kicker">GETTING STARTED</div><h2>Set up your workspace</h2></div><span className="panel-icon"><ClipboardList size={20}/></span></div>
              <p className="panel-description">Follow the steps to prepare your centralized catalog.</p>
              <div className="steps">
                <Step number="01" title="Create an account" description="Sign in with your platform account." done={!!session}/>
                <Step number="02" title="Create a workspace" description="Set up your organization and ownership." done={!!current}/>
                <Step number="03" title="Connect a Shopify store" description={connections.data?.simulation ? 'Simulation mode. No live store changes.' : 'Verify store identity and product access.'} done={connections.data?.stores.some(s=>s.status==='connected') ?? false}/>
              </div>
              {authReady && !current && <button className="text-action" onClick={() => setDialog(session ? 'workspace' : 'auth')}>{session ? 'Create workspace' : 'Sign in to continue'} <ArrowRight size={16}/></button>}
              {current && <button className="text-action" onClick={()=>setView('stores')}>Manage stores <ArrowRight size={16}/></button>}
            </section>
            <section className="panel"><div className="panel-header"><div><div className="section-kicker">PLATFORM</div><h2>Workspace status</h2></div><span className="panel-icon"><Activity size={20}/></span></div>
              <div className="status-list"><Status label="API service" value={health.isSuccess ? 'Online' : health.isPending ? 'Checking' : 'Offline'} good={health.isSuccess}/>
                <Status label="Authentication" value={supabase ? 'Configured' : 'Setup required'} good={!!supabase}/>
                <Status label="Catalog module" value="Available" good/><Status label="Shopify sync" value="Simulation"/></div>
              <div className="notice"><CircleHelp size={18}/><span>{supabase ? 'Workspace access is verified by the API.' : 'Configure Supabase in the root .env to enable sign-in.'}</span></div>
            </section>
          </div>
        </> : view==='regional'? <Regional key={current?.id??'none'} org={current} userId={session?.user.id} setup={()=>setDialog(session?'workspace':'auth')}/>
        : view==='sync'? <Sync key={current?.id??'none'} org={current} userId={session?.user.id} listings={()=>{setRegional(null);setView('listings')}} setup={()=>setDialog(session?'workspace':'auth')}/>
        : view==='listings'? <Listings key={current?.id??'none'} organization={current} userId={session?.user.id} initial={regional&&regional.org===current?.id?regional.product:undefined} onCatalog={()=>setView('catalog')} onStores={()=>setView('stores')} onSetup={()=>setDialog(session?'workspace':'auth')}/>
        : view === 'stores' ? <Stores key={current?.id ?? 'none'} organization={current} userId={session?.user.id} notice={storeNotice} onSetup={()=>setDialog(session?'workspace':'auth')}/> : view === 'catalog' ? <Catalog key={current?.id ?? 'none'} organization={current} userId={session?.user.id} onListings={product=>{if(current)setRegional({org:current.id,product});setView('listings')}} onSetup={() => setDialog(session ? 'workspace' : 'auth')}/> : <>
          <div className="page-heading"><div><div className="eyebrow"><span/> WORKSPACE</div><h1>Workspace settings</h1><p>Review the organization selected for this session.</p></div>
            <button className="primary" onClick={() => setDialog(session ? 'workspace' : 'auth')}><Plus size={18}/> Create workspace</button></div>
          <section className="panel settings-panel"><h2>Organization details</h2>
            {current ? <div className="status-list"><Status label="Name" value={current.name}/><Status label="Base currency" value={current.baseCurrency}/><Status label="Role" value={current.role}/></div> : <p className="panel-description">Sign in and create a workspace to see organization details.</p>}
          </section>
        </>}
        <footer className="content-footer">Catalog Relay <span>·</span> Workspace console</footer>
      </div>
    </main>
    {dialog && <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) setDialog(null); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={e => { if (e.key === 'Escape') setDialog(null); }}>
        <button className="close" aria-label="Close dialog" onClick={() => setDialog(null)}><X size={19}/></button>
        {dialog === 'auth' ? <AuthForm onDone={() => setDialog(null)}/> : <WorkspaceForm pending={createOrg.isPending} error={createOrg.error?.message} onSubmit={name => createOrg.mutate(name)}/>}
      </div>
    </div>}
  </div>;
}
function Metric({ icon: Icon, label, value, caption }: { icon: typeof Building2; label: string; value: string; caption: string }) {
  return <div className="metric"><div className="metric-top"><span>{label}</span><Icon size={19}/></div><strong>{value}</strong><small>{caption}</small></div>;
}
function Step({ number, title, description, done }: { number: string; title: string; description: string; done?: boolean }) {
  return <div className="step"><span className={'step-num ' + (done ? 'done' : '')}>{done ? '✓' : number}</span><div><strong>{title}</strong><small>{description}</small></div></div>;
}
function Status({ label, value, good }: { label: string; value: string; good?: boolean }) {
  return <div className="status-row"><span>{label}</span><strong className={good ? 'badge good' : 'badge'}>{value}</strong></div>;
}
function AuthForm({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [signup, setSignup] = useState(false); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); if (!supabase) return;
    setBusy(true); setMessage('');
    const result = signup ? await supabase.auth.signUp({ email, password }) : await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (result.error) setMessage(result.error.message);
    else if (result.data.session) onDone();
    else setMessage('Check your email to confirm your account.');
  }
  return <><div className="section-kicker">ACCOUNT ACCESS</div><h2 id="dialog-title">{signup ? 'Create an account' : 'Sign in'}</h2>
    {!supabase ? <p className="panel-description">Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in the root .env, then restart the frontend.</p> :
    <form onSubmit={e => void submit(e)}><label>Email<input autoFocus type="email" required value={email} onChange={e => setEmail(e.target.value)}/></label>
      <label>Password<input type="password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)}/></label>
      {message && <p role="status" className="notice">{message}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}</button>
      <button type="button" className="text-action" onClick={() => { setSignup(!signup); setMessage(''); }}>{signup ? 'Use an existing account' : 'Create an account'}</button>
    </form>}</>;
}
function WorkspaceForm({ onSubmit, pending, error }: { onSubmit: (name: string) => void; pending: boolean; error: string | undefined }) {
  const [name, setName] = useState('');
  return <><div className="section-kicker">ORGANIZATION</div><h2 id="dialog-title">Create workspace</h2>
    <form onSubmit={e => { e.preventDefault(); onSubmit(name); }}><label>Workspace name<input autoFocus required minLength={2} maxLength={100} value={name} onChange={e => setName(e.target.value)}/></label>
    <p className="panel-description">The initial base currency is USD.</p>{error && <p role="alert" className="error">{error}</p>}
    <button className="primary" disabled={pending}>{pending ? 'Creating…' : 'Create workspace'}</button></form></>;
}

