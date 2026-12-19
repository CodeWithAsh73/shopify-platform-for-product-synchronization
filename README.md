# Catalog Relay

A multi-tenant Shopify product information platform. PostgreSQL owns the central catalog and regional listing data. Shopify stores will receive asynchronous projections.

## Current implementation

The foundation includes a Next.js dashboard, Express API, separate BullMQ worker, Prisma schema and migrations, Supabase session verification, organization creation and switching, and a first catalog workflow. Products support initial variants, title and description edits, archival, revision checks and transactional outbox events.

The Stores screen supports simulated onboarding, expiring OAuth, eligible legacy tokens and connection checks. The worker handles renewal checks and health jobs. See [Shopify store connections](docs/13-shopify-connections.md). The [regional listings editor](docs/14-regional-listings.md) assigns products to stores and previews draft titles, descriptions and variant price overrides. The [synchronization dashboard](docs/15-simulated-sync.md) tracks per-store mock deliveries, retries and reconciliation. The [regional pricing and localization dashboard](docs/16-regional-pricing-localization.md) supports versioned store policies and translation review. Live Shopify writes are disabled.

## Requirements

- Node.js 24 LTS and pnpm 10.34.5
- PostgreSQL and Redis for a fully configured local environment
- A dedicated Supabase development project with Auth enabled for sign-in

Exact dependency versions are in the package manifests and pnpm-lock.yaml.

## Run locally

1. Run `pnpm install --frozen-lockfile`.
2. Copy `.env.example` to `.env` and configure values privately. Keep the file out of Git.
3. Configure the Supabase project URL in both `SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_URL`. Set the browser publishable key in `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. The API verifies asymmetric Supabase JWTs using the project's JWKS endpoint.
4. Configure `DATABASE_URL`, `DIRECT_URL` and `REDIS_URL`. Use a dedicated development database. The migration role must own the tables or be appropriately authorized. Configure a restricted backend role with suitable RLS access before deployment.
5. Review the SQL under `packages/database/prisma/migrations`. With authorization for your identified development database, run `pnpm db:deploy`. This command applies the checked-in migrations.
6. Run `pnpm dev`. Open http://localhost:3000. The API listens on port 4000.

For local infrastructure, `docker compose up -d postgres redis` starts loopback-only services. The Compose PostgreSQL instance uses trust authentication for isolated local development only. Its connection URL is `postgresql://postgres@localhost:5432/relay`. Supabase Auth must still be configured separately. Never expose these development services publicly.

Supabase email confirmation and redirect URLs must be configured for the frontend origin. Without credentials the dashboard renders its setup state and protected API routes remain unavailable.

## Verification

Run `pnpm db:validate`, then `pnpm db:generate` on a fresh checkout or after a schema change. Follow with `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. Tests include JWT validation, tenant access checks and migration execution in embedded PostgreSQL. Database deployment and real Supabase or Shopify integration require a separately configured development environment.

## Layout

- `apps/frontend` — Next.js dashboard
- `apps/backend` — Express API and domain operations
- `apps/worker` — separate BullMQ process
- `packages/database` — Prisma schema and forward-only migrations
- `packages/config` and `packages/queue` — shared configuration and Redis connections
- `docs` and `assets` — product requirements, architecture and visual references

See [implementation progress](docs/09-implementation-progress.md) for verification and remaining work.

