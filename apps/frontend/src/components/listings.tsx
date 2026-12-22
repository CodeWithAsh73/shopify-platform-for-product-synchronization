'use client';
import { useState, useRef, useEffect, type ReactNode } from 'react';
import { useQuery, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Eye, Layers3, Pencil, Plus, Store, X } from 'lucide-react';
import { api, type Organization } from '../lib/auth';
import { displayPrice, type Product } from './catalog';
import { useStores } from './stores';
import { ShopifyPublishDialog } from './shopify-publish-dialog';
import { BulkShopifyDialog } from './bulk-shopify-dialog';
import './listings.css';

type RegionalVariant = {
  id: string;
  label: string;
  sku: string;
  basePrice: string;
  inheritedPrice: string | null;
  override: string | null;
  overrideCurrency: string | null;
  price: string | null;
};
type Listing = {
  id: string;
  productRevision: number;
  desiredRevision: number;
  storeId: string;
  domain: string;
  currency: string;
  enabled: boolean;
  status: string;
  title: string;
  description: string;
  titleOverride: string | null;
  descriptionOverride: string | null;
  variants: RegionalVariant[];
};
type Page = { products: Product[]; nextCursor: string | null };
type Props = {
  organization: Organization | undefined;
  userId: string | undefined;
  initial?: Product | undefined;
  onCatalog: () => void;
  onStores: () => void;
  onSetup: () => void;
};

function Modal({ name, close, children }: { name: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className="listing-dialog"
      ref={ref}
      aria-label={name}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="listing-head">
        <h2>{name}</h2>
        <button aria-label="Close dialog" onClick={close}>
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Listings({ organization: org, userId, initial, onCatalog, onSetup, onStores }: Props) {
  const [selected, setSelected] = useState(initial?.id ?? '');
  const base = '/organizations/' + org?.id + '/products';
  const products = useInfiniteQuery({
    queryKey: ['regional-products', userId, org?.id],
    enabled: !!org && !!userId,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<Page>(base + (pageParam ? '?cursor=' + pageParam : '')),
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = products.data?.pages.flatMap((p) => p.products) ?? [];
  if (initial && !rows.some((x) => x.id === initial.id) && products.hasNextPage) rows.push(initial);
  const product = rows.find((p) => p.id === selected) ?? rows[0];
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <span /> DISTRIBUTION
          </div>
          <h1>Regional listings</h1>
          <p>Assign products to stores and preview each draft before publication.</p>
        </div>
        <button className="text-action" onClick={onCatalog}>
          Open catalog <ArrowRight size={16} />
        </button>
      </div>
      {!org ? (
        <section className="panel empty">
          <h2>Select a workspace</h2>
          <button className="primary" onClick={onSetup}>
            Get started
          </button>
        </section>
      ) : products.isPending ? (
        <p>Loading catalog…</p>
      ) : products.isError ? (
        <button className="text-action" onClick={() => void products.refetch()}>
          Retry loading products
        </button>
      ) : !product ? (
        <section className="panel empty">
          <Layers3 size={32} />
          <h2>No products yet</h2>
          <p>Create a catalog product to start assigning regional drafts.</p>
          <button className="primary" onClick={onCatalog}>
            Open catalog
          </button>
        </section>
      ) : (
        <div className="regional">
          <div className="panel listing-picker">
            <div className="panel-icon">
              <Layers3 size={22} />
            </div>
            <label>
              Catalog product
              <select value={product.id} onChange={(e) => setSelected(e.target.value)}>
                {rows.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} · {p.variants[0]?.sku || p.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            {products.hasNextPage && (
              <button
                className="text-action"
                onClick={() => void products.fetchNextPage()}
                disabled={products.isFetchingNextPage}
              >
                Load more
              </button>
            )}
            <small>
              {product.variants.length} {product.variants.length === 1 ? 'variant' : 'variants'} ·{' '}
              {product.baseCurrency} · v{product.revision}
            </small>
          </div>
          <ProductListings
            key={product.id}
            product={product}
            org={org}
            userId={userId}
            onStores={onStores}
            refresh={() => void products.refetch()}
          />
        </div>
      )}
    </>
  );
}
function ProductListings({
  product,
  org,
  userId,
  onStores,
  refresh,
}: {
  product: Product;
  org: Organization;
  userId: string | undefined;
  onStores: () => void;
  refresh: () => void;
}) {
  const client = useQueryClient();
  const stores = useStores(org.id, userId);
  const canEdit = org.role !== 'VIEWER';
  const base = '/organizations/' + org.id + '/products/' + product.id;
  const listingKey = ['listings', userId, org.id, product.id];
  const query = useQuery({
    queryKey: listingKey,
    queryFn: () => api<{ revision: number; listings: Listing[] }>(base + '/listings'),
  });
  const [picked, setPicked] = useState<string[]>([]);
  const [modal, setModal] = useState<'assign' | { listing: Listing; edit: boolean } | null>(null);
  const [publish, setPublish] = useState<Listing | null>(null);
  const [bulk, setBulk] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [note, setNote] = useState('');
  const listings = query.data?.listings ?? [];
  const choices =
    stores.data?.stores.filter((s) => s.status === 'connected' && !listings.some((l) => l.storeId === s.id)) ?? [];
  function open(next: typeof modal) {
    setPicked([]);
    setNote('');
    setError('');
    setModal(next);
  }
  const close = () => {
    if (!busy) open(null);
  };
  async function save(url: string, method: string, body: object, message: string) {
    setBusy(true);
    setError('');
    try {
      await api(base + url, { method, body: JSON.stringify(body) });
      setNote(message);
      setModal(null);
      await client.invalidateQueries({ queryKey: listingKey });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the changes.');
    } finally {
      setBusy(false);
    }
  }
  const reload = () => {
    close();
    refresh();
    void query.refetch();
    void stores.refetch();
  };
  if (stores.isPending || query.isPending) return <p>Loading listings…</p>;
  if (stores.isError || query.isError)
    return (
      <section className="panel">
        <p role="alert">Could not load the latest store data.</p>
        <button className="text-action" onClick={reload}>
          Reload
        </button>
      </section>
    );
  if (query.data.revision !== product.revision)
    return (
      <section className="panel">
        Product changed.{' '}
        <button className="text-action" onClick={reload}>
          Reload
        </button>
      </section>
    );
  const assignButton =
    canEdit && choices.length > 0 ? (
      <button className="primary" onClick={() => open('assign')}>
        <Plus size={16} />
        Assign stores
      </button>
    ) : null;
  const feedback = error && (
    <div className="error" role="alert">
      {error}{' '}
      <button type="button" className="text-action" onClick={reload}>
        Reload
      </button>
    </div>
  );
  return (
    <section className="panel listing-table">
      <div className="listing-head">
        <div>
          <h2>Store drafts ({listings.length})</h2>
          <p>Review each store draft before sending it to Shopify.</p>
        </div>
        <div className="draft-actions">{assignButton}
          {['OWNER', 'ADMIN'].includes(org.role) && stores.data.publishingEnabled &&
            stores.data.stores.some(s => !s.simulation && s.status === 'connected') && (
              <button className="primary" onClick={() => setBulk(true)}>Create/update across stores</button>
            )}
        </div>
      </div>
      {note && (
        <p className="notice" role="status">
          <Check size={16} />
          {note}
        </p>
      )}
      {!listings.length ? (
        <div className="empty">
          <Store size={29} />
          <h2>No stores assigned</h2>
          <p>
            {!canEdit
              ? 'A catalog editor can assign this product.'
              : choices.length
                ? 'Choose one or more stores. Each draft starts with the catalog values.'
                : 'Connect a store before assigning this product.'}
          </p>
          {!choices.length && (
            <button className="primary" onClick={onStores}>
              View stores
            </button>
          )}
        </div>
      ) : (
        listings
          .slice()
          .sort((a, b) => a.domain.localeCompare(b.domain))
          .map((l) => {
            const n =
              Number(l.titleOverride !== null) +
              Number(l.descriptionOverride !== null) +
              l.variants.filter((v) => v.override !== null).length;
            return (
              <article className="draft" key={l.id}>
                <div>
                  <strong>{l.domain}</strong>
                  <small>
                    {l.currency} · Draft v{l.desiredRevision}
                  </small>
                </div>
                <div>
                  <strong>{l.title}</strong>
                  <small>{n ? n + ' local override' + (n === 1 ? '' : 's') : 'Inherits from catalog'}</small>
                </div>
                <span className="draft-state" data-state={l.status}>
                  {l.status}
                </span>
                <div className="draft-actions">
                  <button onClick={() => open({ listing: l, edit: false })}>
                    <Eye size={16} />
                    Preview
                  </button>
                  {canEdit && (
                    <button onClick={() => open({ listing: l, edit: true })}>
                      <Pencil size={15} />
                      Edit
                    </button>
                  )}
                  {['OWNER', 'ADMIN'].includes(org.role) && stores.data.publishingEnabled &&
                    stores.data.stores.some(s => s.id === l.storeId && !s.simulation && s.status === 'connected') && (
                      <button onClick={() => setPublish(l)}>Send to Shopify</button>
                    )}
                </div>
              </article>
            );
          })
      )}
      {publish && <ShopifyPublishDialog org={org.id} listingId={publish.id} storeId={publish.storeId}
        revision={publish.desiredRevision} title={publish.title} domain={publish.domain} variants={publish.variants}
        close={() => setPublish(null)} />}
      {bulk && <BulkShopifyDialog org={org.id} productId={product.id} revision={product.revision} title={product.title}
        stores={stores.data.stores} close={() => { setBulk(false); void query.refetch(); }} />}
      {modal === 'assign' ? (
        <Modal name="Assign stores" close={close}>
          <p>
            Choose destinations for <b>{product.title}</b>. Existing listings stay unchanged.
          </p>
          <button
            className="text-action"
            disabled={busy}
            onClick={() => setPicked(picked.length ? [] : choices.slice(0, 50).map((s) => s.id))}
          >
            {picked.length
              ? 'Clear selection'
              : choices.length > 50
                ? 'Select first 50 stores'
                : 'Select all eligible stores'}
          </button>
          {choices.map((s) => (
            <label className="store-choice" key={s.id}>
              <input
                type="checkbox"
                disabled={busy || (picked.length >= 50 && !picked.includes(s.id))}
                checked={picked.includes(s.id)}
                onChange={(e) =>
                  setPicked(e.target.checked ? [...picked, s.id] : picked.filter((id) => id !== s.id))
                }
              />
              <strong>{s.domain}</strong>
              <small>{s.currency}</small>
            </label>
          ))}
          {feedback}
          <button
            className="primary"
            disabled={!picked.length || busy}
            onClick={() =>
              void save(
                '/assign',
                'POST',
                { storeIds: picked, productRevision: product.revision },
                'Drafts assigned. Review each store before publishing.',
              )
            }
          >
            {busy ? 'Assigning…' : 'Assign selected (' + picked.length + ')'}
          </button>
        </Modal>
      ) : (
        modal && (
          <Modal name={modal.edit ? 'Edit regional draft' : 'Draft preview'} close={close}>
            <Editor
              product={product}
              listing={modal.listing}
              edit={modal.edit}
              busy={busy}
              feedback={feedback}
              submit={(body) => void save('/listings/' + modal.listing.id, 'PATCH', body, 'Regional draft saved.')}
            />
          </Modal>
        )
      )}
    </section>
  );
}
function Editor({
  product,
  listing: l,
  edit,
  busy,
  feedback,
  submit,
}: {
  product: Product;
  listing: Listing;
  edit: boolean;
  busy: boolean;
  feedback: ReactNode;
  submit: (body: object) => void;
}) {
  const [title, setTitle] = useState(l.titleOverride),
    [description, setDescription] = useState(l.descriptionOverride);
  const [enabled, setEnabled] = useState(l.enabled);
  const [prices, setPrices] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(l.variants.map((v) => [v.id, v.override])),
  );
  const [preview, setPreview] = useState(!edit);
  function save() {
    const updates = l.variants
      .filter((v) => prices[v.id] !== v.override)
      .map((v) => ({ variantId: v.id, price: prices[v.id] }));
    submit({
      expectedRevision: l.desiredRevision,
      productRevision: l.productRevision,
      enabled,
      titleOverride: title,
      descriptionOverride: description,
      currency: l.currency,
      prices: updates,
    });
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <p className="draft-meta">
        {l.domain} · {l.currency} · Draft only
      </p>
      {preview ? (
        <div className="draft-preview">
          <div className="section-kicker">{enabled ? 'REGIONAL PREVIEW' : 'PAUSED'}</div>
          <h2>{title ?? product.title}</h2>
          <p>{description ?? product.description}</p>
          {l.variants.map((v) => {
            const value = prices[v.id] ?? v.inheritedPrice;
            const mismatch =
              v.override !== null && v.overrideCurrency !== l.currency && prices[v.id] === v.override;
            return (
              <div className="price-line" key={v.id}>
                <div>
                  {v.label}
                  <small>{v.sku || 'No SKU'}</small>
                </div>
                <b>{!value || mismatch ? 'Needs local price' : l.currency + ' ' + displayPrice(value)}</b>
              </div>
            );
          })}
          {l.variants.some(v => prices[v.id] == null && v.inheritedPrice === null) && (
            <p>To convert catalog prices, save a matching store policy in Pricing and localization, then apply it to existing variants.</p>
          )}
        </div>
      ) : (
        <>
          <label className="override">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Enabled for this store
          </label>
          <label className="override">
            <input
              type="checkbox"
              checked={title !== null}
              onChange={(e) => setTitle(e.target.checked ? product.title : null)}
            />
            Override title
          </label>
          {title === null ? (
            <p className="inherit">{product.title}</p>
          ) : (
            <input
              aria-label="Local title"
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          )}
          <label className="override">
            <input
              type="checkbox"
              checked={description !== null}
              onChange={(e) => setDescription(e.target.checked ? product.description : null)}
            />
            Override description
          </label>
          {description === null ? (
            <p className="inherit">{product.description || 'No catalog description'}</p>
          ) : (
            <textarea
              aria-label="Local description"
              maxLength={10000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          )}
          <div>
            <strong>Variant prices · {l.currency}</strong>
            <p>Unchecked fields use the saved store pricing policy or the catalog price when currencies match.</p>
          </div>
          {l.variants.map((v) => (
            <div className="price-line" key={v.id}>
              <div>
                <strong>{v.label}</strong>
                <small>
                  {v.sku} · {product.baseCurrency} {displayPrice(v.basePrice)}
                </small>
              </div>
              <label className="override">
                <input
                  aria-label={'Override price for ' + v.label}
                  type="checkbox"
                  checked={prices[v.id] != null}
                  onChange={(e) =>
                    setPrices({
                      ...prices,
                      [v.id]: e.target.checked
                        ? v.inheritedPrice !== null ? displayPrice(v.inheritedPrice) : ''
                        : null,
                    })
                  }
                />
                Override
              </label>
              {prices[v.id] != null && (
                <input
                  className="regional-price"
                  aria-label={'Price for ' + v.label}
                  required
                  inputMode="decimal"
                  pattern="[0-9]{1,14}([.][0-9]{1,6})?"
                  value={prices[v.id] ?? ''}
                  onChange={(e) => setPrices({ ...prices, [v.id]: e.target.value })}
                />
              )}
              {v.override !== null && v.overrideCurrency !== l.currency && prices[v.id] === v.override && (
                <p role="alert">Saved in {v.overrideCurrency}. Reset or update this price.</p>
              )}
            </div>
          ))}
        </>
      )}
      {feedback}
      {edit && (
        <div className="draft-actions">
          <button type="button" disabled={busy} onClick={() => setPreview(!preview)}>
            {preview ? 'Back to editing' : 'Preview changes'}
          </button>
          {!preview && (
            <button className="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save draft'}
            </button>
          )}
        </div>
      )}
    </form>
  );
}
