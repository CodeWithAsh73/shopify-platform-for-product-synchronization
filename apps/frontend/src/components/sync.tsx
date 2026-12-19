"use client";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, ChevronDown, RefreshCw, Layers3 } from "lucide-react";
import { api, type Organization } from "../lib/auth";
import "./sync.css";

type Job = {
  id: string;
  title: string;
  domain: string;
  revision: number;
  desired: number;
  applied: number;
  state: string;
  result: string | null;
  createdAt: string;
  availableAt: string;
  lastVerified: string | null;
  externalId: string | null;
  connection: string;
  enabled: boolean;
  archived: boolean;
  checkOnly: boolean;
  history: { dispatchNo: number; result: string; createdAt: string }[];
};
const labels: Record<string, string> = {
  PENDING: "Pending",
  LEASED: "Dispatching",
  QUEUED: "Queued",
  SYNCED: "Verified",
  PAUSED: "Paused",
  ARCHIVED: "Archived",
  BLOCKED: "Blocked",
  FAILED: "Failed",
  RETRY: "Retry scheduled",
  DRIFTED: "Mismatch",
  SUPERSEDED: "Superseded",
};
const reasons: Record<string, string> = {
  VERIFIED: "Draft saved and verified",
  MATCHED: "Store draft matches",
  ACCESS: "The editor no longer has access",
  OFFLINE: "Check the store connection and product permissions",
  PRICING: "Set the missing regional prices",
  INVALID: "Review the saved draft",
  RATE_LIMIT: "Store rate limit reached",
  TIMEOUT: "Confirmation timed out",
  UNAVAILABLE: "Store unavailable",
  DRIFTED: "The store draft differs from the catalog",
  MISSING: "The mapped product is missing. Review before recreating.",
};
const date = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
const attention = ["FAILED", "BLOCKED", "DRIFTED"];
const active = ["PENDING", "LEASED", "QUEUED", "RETRY"];

export function Sync({
  org,
  userId,
  setup,
  listings,
}: {
  org: Organization | undefined;
  userId: string | undefined;
  setup: () => void;
  listings: () => void;
}) {
  const [cursors, setCursors] = useState<string[]>([]);
  const before = cursors.at(-1);
  const base = "/organizations/" + org?.id + "/sync/jobs";
  const query = useQuery({
    queryKey: ["sync", userId, org?.id, before],
    enabled: !!userId && !!org,
    queryFn: () =>
      api<{ jobs: Job[]; next: string | null }>(
        base + (before ? "?before=" + before : ""),
      ),
    refetchInterval: (q) =>
      q.state.data?.jobs.some((j) => active.includes(j.state)) ? 5000 : 30000,
  });
  const action = useMutation({
    mutationFn: (path: string) => api(base + "/" + path, { method: "POST" }),
    onSuccess: async () => {
      await query.refetch();
    },
  });
  const rows = query.data?.jobs ?? [],
    next = query.data?.next;
  const heading = (
    <div className="page-heading">
      <div>
        <div className="eyebrow">
          <span /> SIMULATED STORES
        </div>
        <h1>Synchronization</h1>
        <p>Track draft deliveries by store. Nothing is published to Shopify.</p>
      </div>
      {org && (
        <button
          className="primary"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw size={16} /> Refresh
        </button>
      )}
    </div>
  );
  if (!org || !userId)
    return (
      <>
        {heading}
        <button className="primary" onClick={setup}>
          {userId ? "Create workspace" : "Sign in"}
        </button>
      </>
    );
  return (
    <>
      {heading}
      {action.error && <p role="alert">{action.error.message}</p>}
      {query.error ? (
        <p role="alert">{query.error.message}</p>
      ) : query.isPending ? (
        <p role="status">Loading deliveries…</p>
      ) : (
        <section className="sync-panel" aria-label="Delivery history">
          <div className="sync-bar">
            <h2>Delivery history</h2>
            <small>
              {before ? "Earlier jobs" : "Most recent first"} · Updated{" "}
              {date(new Date(query.dataUpdatedAt).toISOString())}
            </small>
          </div>
          {!rows.length && !before && (
            <div className="sync-empty">
              <Layers3 size={30} />
              <h3>No deliveries yet</h3>
              <p>
                Assign a product to a simulated store to create its first draft.
              </p>
              <button className="primary" onClick={listings}>
                Regional listings <ArrowRight size={16} />
              </button>
            </div>
          )}
          {rows.map((j) => {
            const current = j.desired === j.revision;
            const canAct =
              current && org.role !== "VIEWER" && !j.archived && j.enabled;
            const retry = attention.includes(j.state);
            const issue =
              j.result && (retry || j.state === "RETRY")
                ? reasons[j.result]
                : null;
            return (
              <details key={j.id} className="sync-job">
                <summary>
                  <div>
                    <strong>{j.title}</strong>
                    <small>{j.domain}</small>
                  </div>
                  <div>
                    Draft v{j.revision}
                    <small>
                      Applied {j.applied} of {j.desired}
                    </small>
                  </div>
                  <div>
                    <span
                      className="sync-state"
                      data-tone={
                        retry
                          ? "warn"
                          : j.state === "SYNCED"
                            ? "ok"
                            : active.includes(j.state)
                              ? "busy"
                              : ""
                      }
                    >
                      {labels[j.state] ?? j.state}
                    </span>
                    <small>
                      {j.connection !== "connected"
                        ? "Store offline"
                        : !current
                          ? "Earlier revision"
                          : j.checkOnly
                            ? "Reconciliation"
                            : date(j.createdAt)}
                    </small>
                  </div>
                  <ChevronDown size={17} />
                </summary>
                <div className="sync-detail">
                  <div>
                    <strong>Store draft</strong>
                    <p>{j.externalId ?? "No mapped product"}</p>
                    <p>
                      {j.lastVerified
                        ? "Last verified " + date(j.lastVerified)
                        : "No confirmed revision"}
                    </p>
                    {issue && <p>{issue}</p>}
                    {j.state === "RETRY" && (
                      <p>Eligible after {date(j.availableAt)}</p>
                    )}
                    {canAct && (retry || j.state === "SYNCED") && (
                      <div className="sync-controls">
                        {retry && j.result !== "MISSING" && (
                          <button
                            disabled={action.isPending}
                            onClick={() => action.mutate(j.id + "/retry")}
                          >
                            Retry
                          </button>
                        )}
                        <button
                          disabled={action.isPending}
                          onClick={() => action.mutate(j.id + "/reconcile")}
                        >
                          Reconcile
                        </button>
                      </div>
                    )}
                  </div>
                  <div>
                    <strong>Recent attempts</strong>
                    {!j.history.length && <p>Waiting for the worker</p>}
                    {j.history.map((h) => (
                      <p key={h.dispatchNo}>
                        {date(h.createdAt)} ·{" "}
                        {reasons[h.result] ?? labels[h.result] ?? h.result}
                      </p>
                    ))}
                  </div>
                </div>
              </details>
            );
          })}
          {(before || next) && (
            <div className="sync-controls sync-bar">
              <button
                disabled={!before}
                onClick={() => setCursors((c) => c.slice(0, -1))}
              >
                Newer
              </button>
              <button
                disabled={!next}
                onClick={() => next && setCursors((c) => [...c, next])}
              >
                Older
              </button>
            </div>
          )}
        </section>
      )}
    </>
  );
}
