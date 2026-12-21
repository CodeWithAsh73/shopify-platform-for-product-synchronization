# Implementation progress

## Foundation

The pnpm and Turborepo workspace runs separate Next.js, Express and Node worker applications. Shared packages provide environment validation, Prisma and Redis connections. The API exposes liveness and readiness endpoints, structured request logging and a disabled-by-default socket connection. The worker handles health jobs when Redis is configured.

## Workspace access

Supabase JWTs are verified against the configured project's JWKS, including issuer, audience and expiration. Organization creation records ownership and an audit entry in one transaction. Organization reads and catalog operations verify membership on the server. Viewer catalog writes are denied. Backend-only tables enable RLS and revoke browser-role access.

## Catalog

The initial catalog supports creation with variants, title and description edits, archival, optimistic revision checks, idempotent creation, and cursor pagination. Product changes, version snapshots, audit entries and outbox events commit together. Prices use PostgreSQL decimal values. The UI supports multiple variants, SKU and price editing, and store-specific drafts.

## Verification and limitations

The schema is validated locally. Tests exercise JWT verification, tenant denial, catalog authorization, and all seven migrations in an embedded PostgreSQL instance, including cross-tenant foreign keys and RLS. Run the verification commands in the README after changes.

All seven checked-in migrations were applied to Catalog Relay Dev in Mumbai. The Vercel dashboard and API are deployed from the CodeWithAsh73 repository. The dashboard targets the primary API domain. Liveness, CORS preflight and rejection of anonymous organization access passed. Readiness returned HTTP 200 for Redis and PostgreSQL. A restricted Prisma read succeeded against the Dev pooler. The Vercel daemon processed a BullMQ health job. The hosted sign-in and catalog checks below passed. Shopify calls remain untested. Docker was unavailable on the development host.

## Hosted Dev verification, 2026-12-18

Three temporary, confirmed Auth accounts signed in through the deployed dashboard. An owner session survived reload. The two owners created separate workspaces. The first created, edited and archived a product. PostgreSQL contained one variant, three matching snapshots, three product audit entries and three pending outbox events. Replaying creation returned the same product. A stale edit returned 409.

Cross-tenant reads and edits returned 404, including an edit addressed through the second tenant's own workspace. A test-only viewer membership was provisioned with an audit record because the application has no invitation workflow yet. The viewer could read, saw no editing controls and received 403 on edit and archive. All three users signed out and the temporary Auth accounts were removed. The two Dev workspaces, memberships and archived product remain. Exclude these QA fixtures from any future live relay. Email delivery, invitations and Shopify delivery were outside this test.

The original three Prisma migration checksums match the checked-in files. See the [deployment runbook](11-deployment-runbook.md) for the restricted history connection.

## Shopify onboarding

The [Stores workflow](13-shopify-connections.md) includes mock authorization, encrypted grants, eligibility controls, scheduled renewal and reconnect handling. The fourth application migration was applied on Dev and reconciled. No live Shopify store was used.

## Regional listings

The [regional editor](14-regional-listings.md) supports assignments, local title and description overrides, per-variant pricing, draft previews and pause controls. The fifth migration added listings. The first hosted edit exposed a missing update policy for variants. The sixth migration scoped variant edits to the selected workspace and product. Both migrations passed local PostgreSQL tests and were applied to Dev and recorded in Prisma. Central edits advance listing versions without deleting omitted variants or overwriting local choices.

The hosted retest created a two-variant product and assigned it to two simulated stores. Repeating the assignment created no duplicates. A partial central edit preserved the omitted variant and the first store's overrides while the second store inherited the new values. Stale updates returned 409. Cross-workspace reads and edits returned 404. Mobile preview, selective reset and pausing passed. After archival, Dev contained nine listing snapshots with nine matching audit entries and nine pending events. Both stores were disconnected and both temporary accounts were removed. Keep archived QA fixtures out of future live dispatch. No Shopify requests were sent.

## Simulated store synchronization

The [draft relay](15-simulated-sync.md) uses leased listing events, BullMQ and the authenticated worker API. The seventh migration adds simulated products and attempt history. Tests cover independent store delivery, Redis handoff recovery, timeouts, throttling, stale revisions, drift, roles, pause and archive behavior. No live Shopify transport is connected to the relay.

## Regional pricing and localization

The [regional dashboard](16-regional-pricing-localization.md) supports decimal pricing policies, manual override precedence and reviewed translations. The eighth migration was applied to Catalog Relay Dev and reconciled with Prisma. AI generation is optional and disabled by default.

## Next work

1. Review worker capacity before relying on continuous processing.
2. Complete the remaining dashboard screens and production readiness checks.

Keep live Shopify writes disabled until a specific development store is explicitly authorized.

# Shopify development draft verification — 2026-12-19

- Verified the configured app's client-credentials grant and product-write scope for the authorized development store.
- Created one Shopify draft with Small and Large variants. Shopify readback confirmed draft status, option values, SKUs and prices.
- The central draft and listing were recorded in the Squadify workspace of Catalog Relay Dev. The one-time intent and verified Shopify identifiers are retained in the outbox.
- General live synchronization and publication remain disabled. The private operation reconciles its existing intent on repeat calls.
- Typecheck, lint, build, migration validation and 30 automated tests passed. No database migration was required.

# Owner-managed Shopify publishing

The dashboard supports encrypted live store credentials and an owner-approved
Shopify delivery queue. See [the connection and publishing guide](17-owner-shopify-publishing.md).
The development migration was approved, applied and reconciled with Prisma.
Local tests use a fake Shopify transport. Live publication requires an owner
request and has not been exercised against a merchant store in this milestone.

## Named product options

The catalog generates combinations from up to three named options, with a limit
of 100 variants. See [the product options guide](18-product-options.md). The
approved development migration was applied and reconciled with Prisma. Shopify
option handling was verified with simulated responses.

## Regional product copy

The [regional copy guide](19-regional-product-copy.md) covers US and India market
settings, automatic review candidates, batch generation and optional AI generation.
Shopify delivery remains an explicit action after approval.

## Regional pricing and multi-store delivery

The [regional copy and delivery guide](19-regional-product-copy.md) covers expanded
market settings, on-demand reference rates, automatic variant pricing and bulk
Shopify draft preparation. The development migration adds the store market field.

