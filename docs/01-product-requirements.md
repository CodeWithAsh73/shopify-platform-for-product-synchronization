# Product requirements (MVP)
## Objective
One catalog across independently connected Shopify stores with localized titles, descriptions, handles, SEO, currencies, prices and publication rules. Tenant: organization; a user may belong to several organizations. Store is never a master data source.
## Personas
Owner creates org, invites staff, connects stores and approves publication; admin configures stores/rules; manager edits authorized catalog/listings; viewer reads allowed data. Permissions are capabilities (products:read/write, stores:connect, listings:publish, pricing:write, sync:retry, members:manage); server derives effective membership and optional store scope.
## Functional requirements
- Onboard with OAuth or supported existing credentials; validate scopes, shop domain and unique ownership, show token health, reconnect/disconnect with queued jobs disabled.
- Central catalog list/search/pagination/filter; create/edit/archive product, variants/options, SKU/barcode, unit weight, media, materials, tags, vendor, category and metadata. Maintain revision and change history.
- Assign products to selected or all enabled eligible stores; preview computed listing and publish draft/active with explicit approval. A newly connected store is not automatically populated until assigned.
- Each regional listing has its own handle, title, rich HTML description, SEO fields, currency, variant price/compare-at, status and mappings. Field modes inherit, manual override, generated. SKU/barcode and physical facts inherit by default, variants may opt out explicitly; collection mapping per store.
- Pricing supports fixed variant/listing override, fixed store markup, percentage, currency conversion, optional rounding and explicit priority; store use base currency, explicit FX source/date and taxes/fees decisions. No automatic AI pricing.
- AI creates translations/localized content from verified source facts and a versioned template. Store candidate and approval state; never publish on failure or regenerate on unrelated edits; preserve manual edits.
- Initial import is preview-first. Match stable ID or explicitly approved unique SKU combination (ambiguities shown). Never merge conflicting records silently. Import from Shopify can establish a new central draft; future updates policy-driven.
- Sync dashboard: desired/applied revision, per-store state, last success/error, retry, pause, reconcile and audit log. Reconciliation detects drift, not blindly mutates.
- Shopify updates: default strict on centrally owned fields; optional explicit approval/import; no unmanaged fields overwritten. Webhook echoes do not re-enqueue fanout. Product deletion in Shopify flags missing mapping; recreate only under approved policy. Uninstall disables credentials/jobs.
## Nonfunctional
Accessible keyboard navigation, responsive desktop-first UI; clear empty/error/loading states, bounded paginated queries. No cross-tenant leak even via IDs, sockets, cache or workers. At-least-once jobs, no loss for committed changes, safe retries, no stale rollback. No direct browser writes to product tables.
## Not in MVP
Shared stock ledger, order/customer/payment management, billing plans, non-Shopify providers, automatic production publishing, warehouse logistics, FX provider purchase. Inventory tracking fields may be stored but actual stock ownership remains store-specific until a later design.
## Decisions still needed before production
Real stores, public vs eligible custom distribution, legal/privacy requirements, regions and languages, default base currency, FX provider, rounding/tax policy, AI provider/model/cost cap, retention, publication and external-change defaults. Use fictitious examples and safe draft flow until confirmed.
