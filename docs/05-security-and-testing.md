# Security and validation
## Guardrails
- Supabase MCP scoped dev project, inspection first, approval for remote schema/paid operations, no destructive SQL. DB migration privilege separate from restricted runtime. Verify current schema after migration.
- Auth verify signed JWT and issuer/audience/expiry, membership lookup and role capabilities on every API/socket. Tenant scoped repositories and composite FKs. Restrict direct DB grants/RLS. Test pooled connections.
- Credentials: AES-256-GCM unique nonce per encryption, AAD binds tenant/store/type, key version and rotation path; production KMS or approved secret manager. No raw keys/token logs, stack dumps, query parameter leakage, API responses. Runtime access server-only. Validate canonical HTTPS shop domain, disallow arbitrary URLs/redirects/SSRF. Webhook HMAC uses raw bytes and timing-safe comparison. OAuth replay prevention. Rate limit auth/webhook appropriate to provider retries. CSP, Helmet, CORS explicit allowlist, CSRF if cookies used; sanitize HTML. Limit upload bytes/type, signed object operations and tenant keys.
- Privacy: store only required product data, no customer/order scope in MVP, documented retention/deletion, audit masking, uninstall handling. Public app distribution/compliance must be reviewed.
## Test matrix
| ID | Scenario | Pass |
|---|---|---|
| AUTH-1 | invalid/expired token | 401, no data |
| TEN-1 | org A reads/writes org B IDs | denied for APIs, sockets, worker and database constraints |
| TEN-2 | unauthorized role publishing | denied, no job |
| SHOP-1 | OAuth state/HMAC invalid or replay | no credentials saved |
| SHOP-2 | concurrent refresh | one refresh winner, valid persisted revision |
| SHOP-3 | manual unsupported token or missing scopes | blocking error/reconnect, no fake webhook |
| CAT-1 | product with 2 options, variants, media | data persisted, stable revisions |
| CAT-2 | concurrent stale edit | 409 and no stale mutation |
| CAT-3 | import ambiguous SKU | review required, no silent merge |
| SYNC-1 | commit fails | no product write or outbox |
| SYNC-2 | broker outage after DB commit | pending event recovered |
| SYNC-3 | duplicate delivery/retry | exactly one logical listing mapping |
| SYNC-4 | uncertain downstream create | lookup/reconcile before repeat |
| SYNC-5 | store A success/B throttled | A remains synced, B retries safely |
| SYNC-6 | revision 2 followed by stale 1 | latest data converges, no false success |
| SYNC-7 | regional override plus master image edit | manual title and price survive |
| SYNC-8 | partial variants input | no accidental removal |
| SYNC-9 | new listing | draft by default |
| SYNC-10 | disconnect/archive while queued | no unauthorized new writes |
| WH-1 | invalid signature or replay | reject or idempotent ack; no repeated effect |
| WH-2 | missed/out-of-order/echo event | reconcile, no sync loop |
| PRICE-1 | decimal/rounding/currency cases | exact results |
| AI-1 | invalid/fabricated content or provider failure | retain old approved listing, human review |
| UI-1 | desktop/mobile/keyboard/error states | usable, no inert action controls |
Build unit tests for pricing/resolver and domain services, Supertest API integration, real isolated Postgres/Redis integration when configured, Playwright UI and fake Shopify end-to-end. Explicitly label mocks vs authorized dev-store tests. Capture results, don't skip silently. Test backups/migrations/roll-forward and replay after Redis loss before production.
