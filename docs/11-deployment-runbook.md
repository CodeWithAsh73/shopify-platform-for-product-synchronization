# Deployment runbook

## Current state

GitHub source is pushed. Catalog Relay Dev was created in the PIM organization in Mumbai (`ap-south-1`). The eight checked-in SQL migrations were applied with user approval through Supabase. All seventeen Catalog Relay application tables have RLS enabled and no SELECT grant for anon or authenticated. The ignored local environment file contains the restricted runtime and Prisma history connections. Never copy it to Git, Notion, a frontend bundle or build logs. Vercel projects frontend-738e and backend are linked to the CodeWithAsh73 repository. The frontend URL is https://frontend-738e.vercel.app. The Express entry point supports Vercel Functions. The API passed readiness with both dependencies. The worker runs as a separate Vercel daemon.

## Vercel deployments

Pushes to main trigger builds for affected projects. Vercel uses the production deployment target for this development application. The web applications and worker target Node 24.x.

| Project | Root | Primary domain |
| --- | --- | --- |
| frontend-738e | apps/frontend | https://frontend-738e.vercel.app |
| backend | apps/backend | https://backend-orpin-omega-76.vercel.app |

Set NEXT_PUBLIC_API_BASE_URL to https://backend-orpin-omega-76.vercel.app/api/v1 and FRONTEND_ORIGIN to https://frontend-738e.vercel.app. Rebuild the dashboard after changing public variables. The team-specific API alias redirects to Vercel sign-in. The primary domain already serves the API, so the existing deployment protection stays in place.

## API and worker

The Express HTTP API runs on Vercel. Only the standalone server supports Socket.IO. The backend uses a sensitive DATABASE_URL for the relay_api user through the Mumbai transaction pooler. The runtime role can select and insert on the seventeen Catalog Relay application tables and update selected product, variant, listing and connection columns. Membership and tenant authorization remain in Express. The role has no RLS bypass, administrative access or delete grants. The Supabase migration creates the password in PostgreSQL and stores it in Vault. Keep DIRECT_URL and the migration identity out of runtime deployments.

The Redis Marketplace resource redis-cinereous-book (Free, 30 MB) supplies REDIS_URL to the backend and catalog-relay-worker production environments. The worker uses no database credentials. It authenticates to the backend for [token renewal](13-shopify-connections.md). Its Vercel project uses the repository root, Dockerfile.worker and the root vercel.json. The catalog-worker daemon runs one 1 GiB instance in iad1. The worker has no public HTTP service and processes platform-health pings alongside its renewal timer and [simulated draft queue](15-simulated-sync.md). The API uses the same private worker identity for lease, acknowledgement and simulated delivery requests.

Vercel Hobby allows 420 GB-hours of provisioned memory and 5 active CPU-hours per team per month. Even an idle 1 GiB worker can exhaust the quota after roughly 17.5 days. Daemons stop when either quota is exhausted. Review [Vercel daemon limits](https://vercel.com/docs/daemons/limits) before relying on full-month availability.

To verify, inspect the daemon with `vercel daemons list --project catalog-relay-worker`. With REDIS_URL injected privately and the queue package built, run `node apps/worker/scripts/check-health.mjs` to enqueue a ping and wait for a result without launching a consumer. Keep Shopify writes disabled.

## Supabase

Catalog Relay Dev (krdgyntlvxiqkunluktn) has eight Catalog Relay migrations. On 2026-12-18 and 2026-12-19 the checked-in SQL and schema were compared with Dev, then Prisma recorded each migration with migrate resolve --applied. All eight SHA-256 checksums matched and migrate status reported an up-to-date database. Do not replay these steps.

| Supabase version | Prisma directory |
| --- | --- |
| 20261218074515 | 20261218000000_foundation |
| 20261218074523 | 20261218000100_catalog |
| 20261218102725 | 20261218110000_relay_api |
| 20261218112224 | 20261218120000_store_connections |
| 20261219045936 | 20261219060000_regional_listings |
| 20261219051514 | 20261219070000_variant_edit_policy |
| 20261219072101 | 20261219080000_simulated_sync |
| 20261219080541 | 20261219090000_regional_pricing |

The one-time Dev operations in [dev-baseline](../packages/database/operations/dev-baseline) are separate from application migrations. Supabase recorded 01_provision.sql as 20261218110941 and 02_restrict.sql as 20261218110958. After the first resolve, the table owner ran 03_history.sql to enable RLS and revoke browser and runtime grants. The administrator revoked schema creation before the remaining two resolves.

DATABASE_URL uses relay_api on the transaction pooler. DIRECT_URL uses relay_prisma on the session pooler. Both use strict TLS with a local public CA in the ignored .env.certs directory. The history login owns only the Prisma metadata table. It has no application table access or schema creation privilege. Future application DDL requires separate review, authorization and a suitable migration identity. Do not use the history login for db:deploy.

Set the public URL and publishable key in the frontend environment. Never commit credentials or copy server secrets into public variables.

## Verification

Run `pnpm db:validate`, `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. Check /health/live for HTTP 200 and JSON status ok with redirects disabled. From the dashboard origin, OPTIONS /api/v1/organizations should return 204 with the correct allowed origin and an anonymous GET should return 401. Check /health/ready separately. HTTP 503 means a dependency is missing or unavailable. For the verified sign-in, tenant and product checks, see the [verification log](09-implementation-progress.md). Repeat these checks on authorized Dev after authentication or database changes. Keep live Shopify writes disabled.

## Variant position migration

On 2026-12-22, the approved `20261222072523_variant_positions` migration was
applied to Catalog Relay Dev in Mumbai and recorded in Prisma history. The
position and RLS checks passed and Prisma reported the schema up to date.
The migration initializes legacy ordering where possible. Merchants can adjust
positions in the catalog editor before their next Shopify delivery.
