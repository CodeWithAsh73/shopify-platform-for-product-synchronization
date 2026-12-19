"use client";
import { useState, type FormEvent } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { api, type Organization } from "../lib/auth";
import "./regional.css";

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
};
type Data = {
  next: string | null;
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
  const [pages, setPages] = useState<string[]>([]);
  const after = pages.at(-1);
  const q = useQuery({
    queryKey: ["regional-settings", userId, org?.id, after],
    enabled: !!org && !!userId,
    queryFn: () => api<Data>(base + (after ? "?after=" + after : "")),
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
          <p>
            Configure store prices and review translations before applying them
            to drafts.
          </p>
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
        <div className="panel-grid">
          <section className="panel">
            <h2>Store pricing policy</h2>
            <form className="regional-form" onSubmit={save}>
              <label>
                Store
                <select
                  value={storeId}
                  onChange={(e) => {
                    setStore(e.target.value);
                    setRate("1");
                    setSource("");
                    setObserved("");
                  }}
                >
                  <option value="">Choose store</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.domain} · {s.currency}
                    </option>
                  ))}
                </select>
              </label>
              {store?.policy && (
                <button
                  type="button"
                  onClick={() => {
                    const p = store.policy!;
                    setRate(p.rate);
                    setFixed(p.fixed);
                    setPercent(p.percent);
                    setSource(p.source);
                    setObserved(
                      new Date(p.observedAt).toISOString().slice(0, 16),
                    );
                    setRounding(p.rounding);
                  }}
                >
                  Load current policy v{store.version}
                </button>
              )}
              <label>
                Exchange rate ({org.baseCurrency} to store currency)
                <input
                  required
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                />
              </label>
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
              <button
                className="primary"
                disabled={
                  !store ||
                  mutation.isPending ||
                  !["OWNER", "ADMIN"].includes(org.role)
                }
              >
                Save policy
              </button>
            </form>
          </section>
          <section className="panel">
            <h2>Listing settings</h2>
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
          </section>
          <section className="panel">
            <h2>Translation review</h2>
            {!q.data?.candidates.length && <p>No candidates yet.</p>}
            {q.data?.candidates.map((c) => (
              <article key={c.id}>
                <small>
                  {listings.find((l) => l.id === c.listingId)?.title ??
                    "Listing"}{" "}
                  · source
                </small>
                <p>{c.source.title}</p>
                <p>{c.source.description}</p>
                <h3>{c.candidate.title}</h3>
                <p>{c.candidate.description}</p>
                <small>
                  {c.locale} · {c.state}
                </small>
                {c.state === "PENDING" &&
                  ["OWNER", "ADMIN"].includes(org.role) && (
                    <div className="regional-form">
                      <button
                        disabled={mutation.isPending}
                        onClick={() =>
                          send("/candidates/" + c.id + "/approve", {})
                        }
                      >
                        Approve
                      </button>
                      <button
                        disabled={mutation.isPending}
                        onClick={() =>
                          send("/candidates/" + c.id + "/reject", {})
                        }
                      >
                        Reject
                      </button>
                    </div>
                  )}
              </article>
            ))}
          </section>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </>
  );
}
