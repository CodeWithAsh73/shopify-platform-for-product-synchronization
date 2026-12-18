# Deployment runbook

## Current state

GitHub source is pushed. Catalog Relay Dev was created in the PIM organization in Mumbai (`ap-south-1`). The two checked-in SQL migrations were applied with user approval through Supabase. All seven application tables have RLS enabled and no SELECT grant for anon or authenticated. The ignored local environment file contains public Supabase settings and development defaults. Database connection strings are still unset. Vercel projects frontend-738e and backend are linked to the CodeWithAsh73 repository. The frontend URL is https://frontend-738e.vercel.app. The Express entry point supports Vercel Functions. Configure private database and Redis URLs before verifying full readiness. The worker requires persistent hosting.

## Vercel frontend

1. Sign in to the intended Vercel team and import the private GitHub repository for a durable deployment. The temporary URL is a frontend demonstration and is not linked to the repository.
2. Select `apps/frontend` as the root directory, Next.js as the framework and Node.js 24.x.
3. Keep pnpm workspace installation enabled. Build with the frontend's `next build` script.
4. Configure the public Supabase URL, publishable key and HTTPS API base URL for the chosen environment. Public variables are embedded at build time.
5. Deploy a preview and check the overview, sign-in and API connectivity.

## API and worker

The Express HTTP entry point supports Vercel Functions and its build is ready. The backend currently uses Vercel Authentication for all deployments, so unauthenticated browser requests redirect to Vercel sign-in. Changing to Standard Protection would make only the production domain public and requires explicit approval. The standalone server retains Socket.IO support. The BullMQ worker requires persistent Node hosting and managed Redis. Configure the authorized development DATABASE_URL and DIRECT_URL privately in Vercel and the worker host. Configure a managed REDIS_URL for the worker and API readiness checks. Never send these values in chat. Socket.IO hosting and worker hosting remain separate tasks.

## Supabase

The development project reference is `krdgyntlvxiqkunluktn`. Supabase records the applied migrations as `20261218074515` and `20261218074523`. Prisma uses the repository migration directory names. Once a private direct connection is configured, verify the schema and SQL against the checked-in files, then use Prisma `migrate resolve --applied` for `20261218000000_foundation` and `20261218000100_catalog` to reconcile Prisma history before any `migrate deploy`. Do not reapply the SQL. Future migrations must follow the reconciled history.

Set server-only database URLs in the API and worker environment. Set the public URL and publishable key in the frontend environment. Never commit credentials or copy server secrets into public variables.

## Verification

Run `pnpm db:validate`, `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. Verify API readiness, sign-in, tenant isolation and a product transaction in the authorized development environment. Keep live Shopify writes disabled.

