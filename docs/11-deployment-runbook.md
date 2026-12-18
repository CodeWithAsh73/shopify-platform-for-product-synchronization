# Deployment runbook

## Current state

GitHub source is pushed. The local environment file contains development defaults and empty Supabase values. Vercel CLI was signed out when checked. No hosted Supabase project or remote migration was created.

## Vercel frontend

1. Sign in to Vercel and import the private GitHub repository.
2. Select `apps/frontend` as the root directory, Next.js as the framework and Node.js 24.x.
3. Keep pnpm workspace installation enabled. Build with the frontend's `next build` script.
4. Configure the public Supabase URL, publishable key and HTTPS API base URL for the chosen environment. Public variables are embedded at build time.
5. Deploy a preview and check the overview, sign-in and API connectivity.

## API and worker

The Express API and BullMQ worker currently run as persistent Node processes. Host them on an appropriate container or Node service, with managed Redis and an authorized development PostgreSQL connection. The current server entry point is not a Vercel Function. Socket.IO and worker hosting need an explicit deployment design before a full hosted environment can be declared ready.

## Supabase

Choose an authorized development organization and region, review the quoted cost, then create the project. Inspect its identity, schema and migration history read-only. Review the checked-in SQL and provision appropriate database access. Apply migrations only to the identified development database with authorization.

Set server-only database URLs in the API and worker environment. Set the public URL and publishable key in the frontend environment. Never commit credentials or copy server secrets into public variables.

## Verification

Run `pnpm db:validate`, `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. Verify API readiness, sign-in, tenant isolation and a product transaction in the authorized development environment. Keep live Shopify writes disabled.

