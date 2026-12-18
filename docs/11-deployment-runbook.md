# Deployment runbook

## Current state

GitHub source is pushed. Catalog Relay Dev was created in the PIM organization in Mumbai (`ap-south-1`). The three checked-in SQL migrations were applied with user approval through Supabase. All seven application tables have RLS enabled and no SELECT grant for anon or authenticated. The ignored local environment file contains public Supabase settings and development defaults. Database credentials stay in the hosted environment. Vercel projects frontend-738e and backend are linked to the CodeWithAsh73 repository. The frontend URL is https://frontend-738e.vercel.app. The Express entry point supports Vercel Functions. The API passed readiness with both dependencies. The worker runs as a separate Vercel daemon.

## Vercel deployments

Pushes to main trigger builds for affected projects. Vercel uses the production deployment target for this development application. The web applications and worker target Node 24.x.

| Project | Root | Primary domain |
| --- | --- | --- |
| frontend-738e | apps/frontend | https://frontend-738e.vercel.app |
| backend | apps/backend | https://backend-orpin-omega-76.vercel.app |

Set NEXT_PUBLIC_API_BASE_URL to https://backend-orpin-omega-76.vercel.app/api/v1 and FRONTEND_ORIGIN to https://frontend-738e.vercel.app. Rebuild the dashboard after changing public variables. The team-specific API alias redirects to Vercel sign-in. The primary domain already serves the API, so the existing deployment protection stays in place.

## API and worker

The Express HTTP API runs on Vercel. Only the standalone server supports Socket.IO. The backend uses a sensitive DATABASE_URL for the relay_api user through the Mumbai transaction pooler. The runtime role can select and insert on the seven application tables and update selected product columns. Membership and tenant authorization remain in Express. The role has no RLS bypass, administrative access or delete grants. The Supabase migration creates the password in PostgreSQL and stores it in Vault. Keep DIRECT_URL and the migration identity out of runtime deployments.

The Redis Marketplace resource redis-cinereous-book (Free, 30 MB) supplies REDIS_URL to the backend and catalog-relay-worker production environments. The worker uses no database credentials. Its Vercel project uses the repository root, Dockerfile.worker and the root vercel.json. The catalog-worker daemon runs one 1 GiB instance in iad1. The worker has no public HTTP service and only processes platform-health ping jobs.

Vercel Hobby allows 420 GB-hours of provisioned memory and 5 active CPU-hours per team per month. Even an idle 1 GiB worker can exhaust the quota after roughly 17.5 days. Daemons stop when either quota is exhausted. Review [Vercel daemon limits](https://vercel.com/docs/daemons/limits) before relying on full-month availability.

To verify, inspect the daemon with `vercel daemons list --project catalog-relay-worker`. With REDIS_URL injected privately and the queue package built, run `node apps/worker/scripts/check-health.mjs` to enqueue a ping and wait for a result without launching a consumer. Keep Shopify writes disabled.

## Supabase

The development project reference is `krdgyntlvxiqkunluktn`. Supabase records the applied migrations as `20261218074515`, `20261218074523` and `20261218102725`. Prisma uses the repository migration directory names. Once a private direct connection is configured, verify the schema and SQL against the checked-in files, then use Prisma `migrate resolve --applied` for `20261218000000_foundation` and `20261218000100_catalog`, then `20261218110000_relay_api` to reconcile Prisma history before any `migrate deploy`. Do not reapply the SQL. Future migrations must follow the reconciled history.

Set the public URL and publishable key in the frontend environment. Never commit credentials or copy server secrets into public variables.

## Verification

Run `pnpm db:validate`, `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. Check /health/live for HTTP 200 and JSON status ok with redirects disabled. From the dashboard origin, OPTIONS /api/v1/organizations should return 204 with the correct allowed origin and an anonymous GET should return 401. Check /health/ready separately. HTTP 503 means a dependency is missing or unavailable. Once it returns 200, verify sign-in, tenant isolation and a product transaction in the authorized development environment. Keep live Shopify writes disabled.

