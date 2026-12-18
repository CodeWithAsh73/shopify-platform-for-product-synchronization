# Implementation progress

## Foundation

The pnpm and Turborepo workspace runs separate Next.js, Express and Node worker applications. Shared packages provide environment validation, Prisma and Redis connections. The API exposes liveness and readiness endpoints, structured request logging and a disabled-by-default socket connection. The worker handles health jobs when Redis is configured.

## Workspace access

Supabase JWTs are verified against the configured project's JWKS, including issuer, audience and expiration. Organization creation records ownership and an audit entry in one transaction. Organization reads and catalog operations verify membership on the server. Viewer catalog writes are denied. Backend-only tables enable RLS and revoke browser-role access.

## Catalog

The initial catalog supports creation with variants, title and description edits, archival, optimistic revision checks, idempotent creation, and cursor pagination. Product changes, version snapshots, audit entries and outbox events commit together. Prices use PostgreSQL decimal values. The UI currently creates one default variant and edits central text. Variant editing and regional listing management remain planned.

## Verification and limitations

The schema is validated locally. Tests exercise JWT verification, tenant denial, catalog authorization, and both migrations in an embedded PostgreSQL instance, including cross-tenant foreign keys and RLS. Run the verification commands in the README after changes.

No Supabase project was visible through MCP during initial implementation. No remote migrations were applied. Supabase sign-in, Prisma against a deployed PostgreSQL server, Redis job processing, and real Shopify calls have not been verified. Docker was unavailable on the development host.

## Next work

1. Configure an identified development Supabase project and verify migration history, grants, sign-in and real database transactions after approval.
2. Complete store onboarding with encrypted credentials, OAuth state validation, scope verification and a fake Shopify adapter.
3. Add listing assignments, overrides and variant editing.
4. Implement the outbox relay, version-aware synchronization, retries and reconciliation.
5. Add deterministic regional pricing, approved localization and the remaining dashboard screens.

Keep live Shopify writes disabled until a specific development store is explicitly authorized.

