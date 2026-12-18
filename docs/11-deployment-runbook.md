# Deployment runbook

## Current state

GitHub source is pushed. Catalog Relay Dev was created in the PIM organization in Mumbai (`ap-south-1`). The two checked-in SQL migrations were applied with user approval through Supabase. All seven application tables have RLS enabled and no SELECT grant for anon or authenticated. The ignored local environment file contains public Supabase settings and development defaults. Database connection strings are still unset. Vercel projects frontend-738e and backend are linked to the CodeWithAsh73 repository. The frontend URL is https://frontend-738e.vercel.app. The Express entry point supports Vercel Functions. Configure private database and Redis URLs before verifying full readiness. The worker requires persistent hosting.

## Vercel deployments

Pushes to main trigger builds for affected projects. Vercel uses the production deployment target for this development application. Both projects use Node 24.x.

| Project | Root | Primary domain |
| --- | --- | --- |
| frontend-738e | apps/frontend | https://frontend-738e.vercel.app |
| backend | apps/backend | https://backend-orpin-omega-76.vercel.app |

Set NEXT_PUBLIC_API_BASE_URL to https://backend-orpin-omega-76.vercel.app/api/v1 and FRONTEND_ORIGIN to https://frontend-738e.vercel.app. Rebuild the dashboard after changing public variables. The team-specific API alias redirects to Vercel sign-in. The primary domain already serves the API, so the existing deployment protection stays in place.

## API and worker

The Express HTTP API runs on Vercel. Only the standalone server supports Socket.IO. Host the BullMQ worker separately on a persistent Node service. Set DATABASE_URL for the restricted development runtime role and REDIS_URL for managed Redis in the backend and worker environments. Keep the migration role and DIRECT_URL confined to the private migration environment. Supabase integration variables on the frontend do not configure the backend. Keep all private credentials out of browser code.

## Supabase

The development project reference is `krdgyntlvxiqkunluktn`. Supabase records the applied migrations as `20261218074515` and `20261218074523`. Prisma uses the repository migration directory names. Once a private direct connection is configured, verify the schema and SQL against the checked-in files, then use Prisma `migrate resolve --applied` for `20261218000000_foundation` and `20261218000100_catalog` to reconcile Prisma history before any `migrate deploy`. Do not reapply the SQL. Future migrations must follow the reconciled history.

Set the public URL and publishable key in the frontend environment. Never commit credentials or copy server secrets into public variables.

## Verification

Run `pnpm db:validate`, `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. Check /health/live for HTTP 200 and JSON status ok with redirects disabled. From the dashboard origin, OPTIONS /api/v1/organizations should return 204 with the correct allowed origin and an anonymous GET should return 401. Check /health/ready separately. HTTP 503 means a dependency is missing or unavailable. Once it returns 200, verify sign-in, tenant isolation and a product transaction in the authorized development environment. Keep live Shopify writes disabled.

