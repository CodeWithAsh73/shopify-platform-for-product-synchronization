"use client";
import { useState, type FormEvent } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type Organization } from "../lib/auth";
import { LoaderCircle } from "lucide-react";
import { ReviewDeleteDialog } from "./review-delete-dialog";
import "./regional.css";

const markets = ['US', 'IN', 'GB', 'CA', 'AU', 'NZ', 'SG', 'AE', 'ZA', 'IE', 'DE', 'FR', 'ES', 'IT', 'JP', 'BR', 'MX', 'NL'];
const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
const translatedMarkets = new Set(['DE', 'FR', 'ES', 'IT', 'JP', 'BR', 'MX', 'NL']);

type Policy = {
  baseCurrency: string;
  currency: string;
  rate: string;
  source: string;
  observedAt: string;
  fixed: string;
  percent: string;
  rounding: string;
  version: number;
};
type Store = {
  id: string;
  domain: string;
  currency: string;
  contentRegion: string | null;
  version: number | null;
  policy: Policy | null;
};
type Listing = {
  id: string;
  productId: string;
  storeId: string;
  title: string;
  description: string;
  productRevision: number;
  desiredRevision: number;
  currency: string;
  pricingPolicy: Policy | null;
  variants: { id: string; price: string | null; override: string | null }[];
};
type Candidate = {
  id: string;
  listingId: string;
  source: { title: string; description: string };
  productRevision: number;
  listingRevision: number;
  candidate: { title: string; description: string };
  state: string;
  locale: string;
  templateVersion?: string;
  provider?: string;
  storeDomain?: string;
};
type Data = {
  next: string | null;
  candidateNext: string | null;
  stores: Store[];
  listings: Listing[];
  candidates: Candidate[];
  aiConfigured: boolean;
};
export function Regional({
  org,
  userId,
  setup,
}: {
  org: Organization | undefined;
  userId: string | undefined;
  setup: () => void;
}) {
  const base = "/organizations/" + org?.id + "/regional";
  const queryClient = useQueryClient();
  const [pages, setPages] = useState<string[]>([]);
  const [candidatePages, setCandidatePages] = useState<string[]>([]);
  const after = pages.at(-1);
  const candidateAfter = candidatePages.at(-1);
  const q = useQuery({
    queryKey: ["regional-settings", userId, org?.id, after, candidateAfter],
    enabled: !!org && !!userId,
    staleTime: 30_000,
    queryFn: () => {
      const params = new URLSearchParams();
      if (after) params.set("after", after);
      if (candidateAfter) params.set("candidateAfter", candidateAfter);
      return api<Data>(base + (params.size ? "?" + params.toString() : ""));
    },
  });
  const [storeId, setStore] = useState(""),
    [listingId, setListing] = useState("");
  const [rate, setRate] = useState("1"),
    [fixed, setFixed] = useState("0"),
    [percent, setPercent] = useState("0");
  const [source, setSource] = useState(""),
    [observed, setObserved] = useState(""),
    [rounding, setRounding] = useState("HALF_UP");
  const [locale, setLocale] = useState("es"),
    [title, setTitle] = useState(""),
    [description, setDescription] = useState("");
  const [message, setMessage] = useState("");
  const [replaceOverrides, setReplaceOverrides] = useState(false);
  const [deleteReview, setDeleteReview] = useState<Candidate | null>(null);
  const rateLookup = useMutation({
    mutationFn: (id: string) => api<{ rate: string; source: string; observedAt: string }>(base + "/stores/" + id + "/exchange-rate", { method: "POST" }),
    onSuccess: (r, id) => {
      if (id !== storeId) return;
      setRate(r.rate); setSource(r.source);
      const date = new Date(r.observedAt);
      setObserved(new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
      setMessage("Reference rate loaded. Review and save the policy.");
    },
    onError: e => setMessage(e.message),
  });
  const applyPrices = useMutation({
    mutationFn: async ({ id, version, replace }: { id: string; version: number; replace: boolean }) => {
      let after: string | null = null, applied = 0, skipped = 0, replaced = 0;
      do {
        const r: { applied: number; skipped: number; replaced: number; next: string | null } = await api(base + "/stores/" + id + "/pricing/apply", {
          method: "POST", body: JSON.stringify({ version, after, replaceOverrides: replace }),
        });
        applied += r.applied; skipped += r.skipped; replaced += r.replaced; after = r.next;
      } while (after);
      return { applied, skipped, replaced };
    },
    onSuccess: async r => { setMessage(`Pricing applied to ${r.applied} listings. ${r.replaced} manual prices replaced; ${r.skipped} unchanged or incompatible.`); setReplaceOverrides(false); await q.refetch(); },
    onError: async e => { setMessage(e.message + " Some listings may have been updated."); await q.refetch(); },
  });
  const [region, setRegion] = useState("");
  const backfill = useMutation({
    mutationFn: async ({ id, provider }: { id: string; provider: 'rules' | 'ai' }) => {
      let after: string | null = null, count = 0;
      do {
        const result: { created: number; next: string | null } = await api(base + "/stores/" + id + "/content-region/generate", {
          method: "POST", body: JSON.stringify({ after, provider }),
        });
        count += result.created;
        after = result.next;
      } while (after);
      return count;
    },
    onSuccess: count => {
      setMessage(count ? count + " regional drafts generated for review." : "No new product copy to review.");
      if (count) void q.refetch();
    },
    onError: async () => { setMessage("Generation stopped. Previously generated drafts are retained; you can retry."); await q.refetch(); },
  });
  const mutation = useMutation({
    mutationFn: async (p: { path: string; body: unknown; method?: string }) =>
      api(base + p.path, {
        method: p.method ?? "POST",
        body: JSON.stringify(p.body),
      }),
    onSuccess: async () => {
      setMessage("Saved.");
      await q.refetch();
    },
    onError: () =>
      setMessage(
        "Request failed. Check the settings and reload if the revision changed.",
      ),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => api(base + "/candidates/" + id, { method: "DELETE" }),
    onSuccess: (_, id) => {
      queryClient.setQueryData<Data>(["regional-settings", userId, org?.id, after, candidateAfter],
        old => old ? { ...old, candidates: old.candidates.filter(review => review.id !== id) } : old);
      setDeleteReview(null);
      setMessage("Review deleted from the list.");
      void queryClient.invalidateQueries({ queryKey: ["regional-settings", userId, org?.id] });
    },
    onError: e => setMessage(e.message),
  });
  const pricePreview = useMutation({
    mutationFn: (path: string) =>
      api<{
        version: number;
        variants: { label: string; price: string | null }[];
      }>(base + path + "/pricing-preview", { method: "POST" }),
    onError: () => setMessage("No matching store policy is available."),
  });
  const stores = q.data?.stores ?? [],
    listings = q.data?.listings ?? [];
  const store = stores.find((s) => s.id === storeId),
    listing = listings.find((l) => l.id === listingId);
  const path = listing
    ? "/products/" + listing.productId + "/listings/" + listing.id
    : "";
  const revision = listing
    ? {
        productRevision: listing.productRevision,
        expectedRevision: listing.desiredRevision,
      }
    : null;
  const send = (path: string, body: unknown, method?: string) => {
    setMessage("");
    mutation.mutate({ path, body, ...(method ? { method } : {}) });
  };
  const localDateTime = (date: Date) =>
    new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  function loadPolicy(selected: Store | undefined) {
    const policy = selected?.policy;
    setRate(policy?.rate ?? (selected?.currency === org?.baseCurrency ? "1" : ""));
    setSource(policy?.source ?? (selected?.currency === org?.baseCurrency ? "Same currency" : ""));
    setObserved(policy ? localDateTime(new Date(policy.observedAt)) :
      selected?.currency === org?.baseCurrency ? localDateTime(new Date()) : "");
    setFixed(policy?.fixed ?? "0");
    setPercent(policy?.percent ?? "0");
    setRounding(policy?.rounding ?? "HALF_UP");
  }
  function chooseStore(id: string) {
    const selected = stores.find(s => s.id === id);
    setStore(id);
    setRegion(selected?.contentRegion ?? "");
    loadPolicy(selected);
    setMessage("");
    setReplaceOverrides(false);
  }
  const examplePrice = 100 * Number(rate) * (1 + Number(percent) / 100) + Number(fixed);
  function save(e: FormEvent) {
    e.preventDefault();
    if (!store || !org) return;
    send(
      "/stores/" + store.id + "/policy",
      {
        expectedVersion: store.version ?? 0,
        policy: {
          baseCurrency: org.baseCurrency,
          currency: store.currency,
          rate,
          fixed,
          percent,
          source,
          observedAt: new Date(observed).toISOString(),
          rounding,
        },
      },
      "PUT",
    );
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <span /> REGIONAL SETTINGS
          </div>
          <h1>Pricing and localization</h1>
          <p>Set up each store’s language and prices, then review product copy before sending it to Shopify.</p>
        </div>
      </div>
      {!org || !userId ? (
        <button className="primary" onClick={setup}>
          Get started
        </button>
      ) : q.isPending ? (
        <p>Loading settings…</p>
      ) : q.error ? (
        <p role="alert">{q.error.message}</p>
      ) : (
        <div className="regional-workspace">
          <section className="panel regional-store-picker">
            <div><span className="regional-step">1</span><h2>Choose a store</h2>
              <p>Both settings below apply to the store you select.</p></div>
            <label className="regional-form">Store
              <select value={storeId} onChange={e => chooseStore(e.target.value)}>
                <option value="">Choose a store</option>
                {stores.map(s => <option key={s.id} value={s.id}>{s.domain} · {s.currency}</option>)}
              </select>
            </label>
            {!stores.length && <p>Connect a store first to configure its settings.</p>}
          </section>
          {message && <p className="regional-feedback" role="status">{message}</p>}
          <div className="regional-steps">
          <section className="panel">
            <div className="regional-step-heading"><span className="regional-step">2</span><h2>Product language</h2></div>
            <div className="regional-form">
              <p>Choose the market whose wording you want for this store.</p>
              <label>Target market
                <select disabled={!store} value={region} onChange={e => setRegion(e.target.value)}>
                  <option value="">Automatic generation off</option>
                  {markets.map(code => <option key={code} value={code}>{countryNames.of(code)} · {translatedMarkets.has(code) ? 'AI language' : 'English'}</option>)}
                </select>
              </label>
              <button className="primary" disabled={!storeId || mutation.isPending || backfill.isPending || !["OWNER", "ADMIN"].includes(org.role)}
                onClick={() => send("/stores/" + storeId + "/content-region", { region: region || null }, "PUT")}>Save market</button>
              <div className="regional-help"><strong>Already have products?</strong>
                <p>After saving the market, generate wording for existing listings. New listings get review drafts automatically for supported English markets.</p></div>
              <button disabled={!storeId || !region || translatedMarkets.has(region) || store?.contentRegion !== region || backfill.isPending || !["OWNER", "ADMIN"].includes(org.role)}
                onClick={() => { setMessage(""); backfill.mutate({ id: storeId, provider: 'rules' }); }}>
                {backfill.isPending ? "Generating…" : "Generate existing product copy"}
              </button>
              {q.data?.aiConfigured && <button disabled={!storeId || !region || store?.contentRegion !== region || backfill.isPending || !["OWNER", "ADMIN"].includes(org.role)}
                onClick={() => {
                  if (window.confirm('Generate AI copy for all existing listings in this store? Product titles and descriptions will be sent to the configured provider and charges may apply.'))
                    backfill.mutate({ id: storeId, provider: 'ai' });
                }}>Generate AI copy for store</button>}
              <small>Review and approve suggested wording below. Suggestions use built-in vocabulary.</small>
              {translatedMarkets.has(region) && <small>This market uses its local language. Generate AI copy for the store or enter copy on each listing.</small>}
            </div>
          </section>
          <section className="panel">
            <div className="regional-step-heading"><span className="regional-step">3</span><h2>Store prices</h2></div>
            <form className="regional-form" onSubmit={save}>
              <p>Convert catalog prices from {org.baseCurrency} to {store?.currency ?? "the store currency"}.</p>
              <button type="button" disabled={!store || rateLookup.isPending || !["OWNER", "ADMIN"].includes(org.role)}
                onClick={() => { setMessage(""); rateLookup.mutate(storeId); }}>
                {rateLookup.isPending ? "Fetching rate…" : "Get reference exchange rate"}
              </button>
              {store?.policy && (
                <button
                  type="button"
                  onClick={() => loadPolicy(store)}
                >
                  Load current policy v{store.version}
                </button>
              )}
              <label>
                Exchange rate (1 {org.baseCurrency} = {store?.currency ?? "store currency"})
                <input
                  required
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                />
              </label>
              <small>Get a reference rate above or enter a verified rate. Use 1 for the same currency.</small>
              <label>
                Rate source
                <input
                  required
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                />
              </label>
              <label>
                Rate observed (local time)
                <input
                  required
                  type="datetime-local"
                  value={observed}
                  onChange={(e) => setObserved(e.target.value)}
                />
              </label>
              <details className="regional-advanced"><summary>Optional price adjustments</summary>
              <div className="regional-form">
              <label>
                Markup percent
                <input
                  required
                  value={percent}
                  onChange={(e) => setPercent(e.target.value)}
                />
              </label>
              <label>
                Fixed markup in store currency
                <input
                  required
                  value={fixed}
                  onChange={(e) => setFixed(e.target.value)}
                />
              </label>
              <label>
                Rounding
                <select
                  value={rounding}
                  onChange={(e) => setRounding(e.target.value)}
                >
                  <option value="HALF_UP">Nearest</option>
                  <option value="UP">Up</option>
                  <option value="DOWN">Down</option>
                </select>
              </label>
              </div></details>
              {store && rate && Number.isFinite(examplePrice) && examplePrice > 0 &&
                <div className="regional-help"><strong>Price preview</strong>
                  <p>{(100).toLocaleString()} {org.baseCurrency} → {examplePrice.toLocaleString(undefined, { maximumFractionDigits: 2 })} {store.currency} (before rounding rules)</p>
                </div>}
              <button
                className="primary"
                disabled={
                  !store ||
                  mutation.isPending ||
                  !["OWNER", "ADMIN"].includes(org.role)
                }
              >
                Save price settings
              </button>
              <label className="pricing-override-choice">
                <input type="checkbox" checked={replaceOverrides} onChange={e => setReplaceOverrides(e.target.checked)} />
                <span>Replace manual variant prices <small>Use the saved policy for all existing listings in this store.</small></span>
              </label>
              <button type="button" disabled={!store?.version || applyPrices.isPending || !["OWNER", "ADMIN"].includes(org.role)}
                onClick={() => {
                  if (!store?.version) return;
                  if (replaceOverrides && !window.confirm("Replace all manual variant prices in this store with the saved pricing policy?")) return;
                  setMessage(""); applyPrices.mutate({ id: store.id, version: store.version, replace: replaceOverrides });
                }}>
                {applyPrices.isPending ? "Applying…" : "Apply saved prices to existing variants"}
              </button>
              <small>Manual prices take priority unless you select the replacement option. New listings use the saved policy automatically.</small>
            </form>
          </section>
          </div>
          <section className="panel">
            <details className="regional-listing-tools">
            <summary className="regional-step-heading"><span className="regional-step">4</span><h2>Individual listing tools</h2><small>Optional</small></summary>
            <div className="regional-form">
              <div>
                <button
                  disabled={!after}
                  onClick={() => {
                    setPages((p) => p.slice(0, -1));
                    setListing("");
                  }}
                >
                  Previous listings
                </button>
                <button
                  disabled={!q.data?.next}
                  onClick={() => {
                    if (q.data?.next) setPages((p) => [...p, q.data!.next!]);
                    setListing("");
                  }}
                >
                  Next listings
                </button>
              </div>
              <label>
                Listing
                <select
                  value={listingId}
                  onChange={(e) => {
                    setListing(e.target.value);
                    setMessage("");
                    setTitle(""); setDescription("");
                  }}
                >
                  <option value="">Choose listing</option>
                  {listings.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.title} ·{" "}
                      {stores.find((s) => s.id === l.storeId)?.domain}
                    </option>
                  ))}
                </select>
              </label>
              {listing && (
                <>
                  <p>
                    Revision {listing.desiredRevision} · {listing.currency}
                  </p>
                  <button disabled={mutation.isPending || !stores.find(s => s.id === listing.storeId)?.contentRegion ||
                    translatedMarkets.has(stores.find(s => s.id === listing.storeId)?.contentRegion ?? '') || !["OWNER", "ADMIN"].includes(org.role)}
                    onClick={() => send(path + "/market-copy", { ...revision, provider: "rules" })}>
                    Generate regional copy
                  </button>
                  {q.data?.aiConfigured && ["OWNER", "ADMIN"].includes(org.role) && (
                    <>
                      <button disabled={mutation.isPending} onClick={() => send(path + "/market-copy", { ...revision, provider: "ai" })}>
                        Generate AI regional copy
                      </button>
                      <small>AI sends this product’s title and description to the configured provider and may incur charges.</small>
                    </>
                  )}
                  <label>Regional title<input value={title} maxLength={200} onChange={e => setTitle(e.target.value)} /></label>
                  <label>Regional description<textarea value={description} maxLength={10000} onChange={e => setDescription(e.target.value)} /></label>
                  <button disabled={!title.trim() || mutation.isPending || !["OWNER", "ADMIN"].includes(org.role)}
                    onClick={() => send(path + "/market-copy", { ...revision, provider: "merchant", copy: { title, description } })}>
                    Submit regional copy for review
                  </button>
                  <p>
                    {listing.variants
                      .map((v) => v.price ?? "Needs price")
                      .join(" / ")}
                  </p>
                  <button
                    disabled={
                      pricePreview.isPending ||
                      !stores.find((s) => s.id === listing.storeId)?.version
                    }
                    onClick={() => pricePreview.mutate(path)}
                  >
                    Preview store pricing
                  </button>
                  {pricePreview.variables === path && pricePreview.data && (
                    <p>
                      Policy v{pricePreview.data.version} ·{" "}
                      {pricePreview.data.variants
                        .map((v) => v.label + " " + (v.price ?? "Unavailable"))
                        .join(" / ")}
                    </p>
                  )}
                  <button
                    disabled={
                      !stores.find((s) => s.id === listing.storeId)?.version ||
                      mutation.isPending
                    }
                    onClick={() =>
                      send(path + "/pricing", {
                        ...revision,
                        policyVersion: stores.find(
                          (s) => s.id === listing.storeId,
                        )?.version,
                      })
                    }
                  >
                    Apply current store policy
                  </button>
                  <label>
                    Translation language
                    <select
                      value={locale}
                      onChange={(e) => setLocale(e.target.value)}
                    >
                      <option value="es">Spanish</option>
                      <option value="fr">French</option>
                    </select>
                  </label>
                  <button
                    disabled={mutation.isPending}
                    onClick={() =>
                      send(path + "/candidates", { ...revision, locale })
                    }
                  >
                    Generate sample translation
                  </button>
                  {q.data?.aiConfigured &&
                    ["OWNER", "ADMIN"].includes(org.role) && (
                      <button
                        disabled={mutation.isPending}
                        onClick={() =>
                          send(path + "/candidates", {
                            ...revision,
                            locale,
                            provider: "ai",
                          })
                        }
                      >
                        Generate AI translation
                      </button>
                    )}
                  <label>
                    Translated title
                    <input
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                  <label>
                    Translated description
                    <textarea
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </label>
                  <button
                    disabled={!title.trim() || mutation.isPending}
                    onClick={() =>
                      send(path + "/candidates", {
                        ...revision,
                        locale,
                        translation: { title, description },
                      })
                    }
                  >
                    Submit translation for review
                  </button>
                </>
              )}
            </div>
            </details>
          </section>
          <section className="panel">
            <div className="regional-step-heading"><span className="regional-step">5</span><h2>Review product copy</h2>
              {q.isFetching && <span className="review-loading" role="status"><LoaderCircle className="review-spinner" size={16} /> Refreshing…</span>}
            </div>
            <p>Compare original and suggested wording. Approve to update the local listing.</p>
            <div className="review-pagination">
              <button disabled={!candidateAfter} onClick={() => setCandidatePages(p => p.slice(0, -1))}>Previous reviews</button>
              <button disabled={!q.data?.candidateNext} onClick={() => {
                if (q.data?.candidateNext) setCandidatePages(p => [...p, q.data!.candidateNext!]);
              }}>Next reviews</button>
            </div>
            {!q.data?.candidates.length && <p>No candidates yet.</p>}
            {!!q.data?.candidates.length && <div className="review-table-scroll" tabIndex={0} role="region" aria-label="Product copy reviews">
              <table className="review-table">
                <thead><tr><th>Store / market</th><th>Original copy</th><th>Suggested copy</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>{q.data.candidates.map(c => <tr key={c.id}>
                  <td><strong>{c.storeDomain ?? "Store"}</strong><small>{c.locale}</small></td>
                  <td><strong>{c.source.title}</strong><p>{c.source.description}</p></td>
                  <td><strong>{c.candidate.title}</strong><p>{c.candidate.description}</p>
                    {c.state === "PENDING" && c.source.title === c.candidate.title && c.source.description === c.candidate.description &&
                      <small>Same as original. Generate a new suggestion or review the wording.</small>}
                    {c.state === "PENDING" && c.provider === 'regional-rules' && c.templateVersion === 'market-copy-v1' &&
                      <small>Earlier regional rules. Generate existing product copy to get the latest suggestion.</small>}
                  </td>
                  <td><span className="review-status" data-state={c.state}>{c.state.toLowerCase()}</span></td>
                  <td><div className="review-actions">
                    {["OWNER", "ADMIN"].includes(org.role) && c.state === "PENDING" && <>
                      <button className="primary" disabled={mutation.isPending || (c.provider === 'regional-rules' && c.templateVersion !== 'market-copy-v2')} onClick={() => send("/candidates/" + c.id + "/approve", {})}>
                        {mutation.isPending && mutation.variables?.path === "/candidates/" + c.id + "/approve" &&
                          <LoaderCircle className="review-spinner" size={15} />} Approve</button>
                      <button disabled={mutation.isPending} onClick={() => send("/candidates/" + c.id + "/reject", {})}>
                        {mutation.isPending && mutation.variables?.path === "/candidates/" + c.id + "/reject" &&
                          <LoaderCircle className="review-spinner" size={15} />} Reject</button>
                    </>}
                    {["OWNER", "ADMIN"].includes(org.role) && ["APPROVED", "REJECTED"].includes(c.state) &&
                      <button className="review-delete" disabled={deleteMutation.isPending} onClick={() => {
                        deleteMutation.reset(); setDeleteReview(c);
                      }}>Delete</button>}
                  </div></td>
                </tr>)}</tbody>
              </table>
            </div>}
          </section>
          {deleteReview && <ReviewDeleteDialog title={deleteReview.candidate.title} state={deleteReview.state}
            busy={deleteMutation.isPending} error={deleteMutation.error?.message ?? null}
            close={() => { if (!deleteMutation.isPending) setDeleteReview(null); }}
            confirm={() => deleteMutation.mutate(deleteReview.id)} />}
        </div>
      )}
    </>
  );
}
