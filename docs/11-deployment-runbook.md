# Deployment runbook

## Current state

GitHub source is pushed. Catalog Relay Dev was created in the PIM organization in Mumbai (`ap-south-1`). The two checked-in SQL migrations were applied with user approval through Supabase. All seven application tables have RLS enabled and no SELECT grant for anon or authenticated. The ignored local environment file contains public Supabase settings and development defaults. Database connection strings are still unset. The Vercel CLI was signed out initially. An accountless temporary frontend deployment succeeded at https://frontend-rust-ten-30.vercel.app and returned HTTP 200. It may expire. The API is not hosted and the temporary frontend uses a same-origin placeholder API path.

## Vercel frontend

1. Sign in to the intended Vercel team and import the private GitHub repository for a durable deployment. The temporary URL is a frontend demonstration and is not linked to the repository.
2. Select `apps/frontend` as the root directory, Next.js as the framework and Node.js 24.x.
3. Keep pnpm workspace installation enabled. Build with the frontend's `next build` script.
4. Configure the public Supabase URL, publishable key and HTTPS API base URL for the chosen environment. Public variables are embedded at build time.
5. Deploy a preview and check the overview, sign-in and API connectivity.

## API and worker

The Express API and BullMQ worker currently run as persistent Node processes. Host them on an appropriate container or Node service, with managed Redis and an authorized development PostgreSQL connection. The current server entry point is not a Vercel Function. Socket.IO and worker hosting need an explicit deployment design before a full hosted environment can be declared ready.

## Supabase

The development project reference is `krdgyntlvxiqkunluktn`. Supabase records the applied migrations as `20261218074515` and `20261218074523`. Prisma uses the repository migration directory names. Once a private direct connection is configured, verify the schema and SQL against the checked-in files, then use Prisma `migrate resolve --applied` for `20261218000000_foundation` and `20261218000100_catalog` to reconcile Prisma history before any `migrate deploy`. Do not reapply the SQL. Future migrations must follow the reconciled history.

Set server-only database URLs in the API and worker environment. Set the public URL and publishable key in the frontend environment. Never commit credentials or copy server secrets into public variables.

## Verification

Run `pnpm db:validate`, `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. Verify API readiness, sign-in, tenant isolation and a product transaction in the authorized development environment. Keep live Shopify writes disabled.

