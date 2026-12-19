# Catalog Relay — Project home

## Overview

A multi-tenant product information platform for independent Shopify stores. PostgreSQL owns the central catalog and regional overrides. Store synchronization is planned as asynchronous, version-aware delivery.

**Stage:** Catalog and regional drafts implemented. Supabase Dev is provisioned and migrated. The dashboard and Express API are deployed on Vercel. PostgreSQL and Redis are connected. A Vercel daemon processes health jobs, connection renewals and simulated draft deliveries.

**Repository:** [Public GitHub repository](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization)

## Completed

- Next.js dashboard, Express API, separate BullMQ worker and pnpm/Turborepo workspace.
- Supabase JWT verification, organization creation and tenant-scoped catalog access.
- Catalog creation, text edits, archiving, initial variants, revision snapshots and transactional outbox records.
- Local migration validation, typecheck, lint, automated tests and production build.
- Public GitHub repository and CI configuration.
- [Vercel frontend](https://frontend-738e.vercel.app) and [Express API](https://backend-orpin-omega-76.vercel.app/health/live) deploy automatically from GitHub. Browser preflight and unauthenticated access checks passed.
- Supabase Catalog Relay Dev provisioned in Mumbai. All eight Catalog Relay migrations applied and RLS and browser-role grants verified.
- The API passed readiness with PostgreSQL and Redis. The worker processed a health job.
- Hosted sign-in, role checks, cross-tenant isolation and all three catalog revisions verified. Prisma history reconciled.
- Private Notion project home, tracker and document library verified.

- Simulated Shopify onboarding and automatic renewal for expiring credentials.
- [Regional listings](14-regional-listings.md), preview, local overrides and variant editing.

- [Simulated synchronization](15-simulated-sync.md) with per-store delivery history, retries and reconciliation.

- [Regional pricing and localization](16-regional-pricing-localization.md) with versioned policies and translation review.

## Future work

- Add regional pricing and localization with approvals.
- Review the Hobby daemon quota before relying on continuous processing.

## Documentation

- [Product requirements](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/blob/main/docs/01-product-requirements.md)
- [Architecture](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/blob/main/docs/02-architecture.md)
- [Database contract](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/blob/main/docs/03-database.md)
- [API and integrations](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/blob/main/docs/04-api-and-integrations.md)
- [Security and testing](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/blob/main/docs/05-security-and-testing.md)
- [Delivery roadmap](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/blob/main/docs/06-delivery-roadmap.md)
- [UI reference](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/blob/main/docs/07-ui-reference.md)
- [Sources](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/blob/main/docs/08-sources.md)
- [Implementation progress](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/blob/main/docs/09-implementation-progress.md)
- [Deployment runbook](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/blob/main/docs/11-deployment-runbook.md)
- [Implementation prompt](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/blob/main/CODEX_PROMPT.md)
- [Design images and diagrams](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization/tree/main/assets)
- [Complete source and migrations](https://github.com/CodeWithAsh73/shopify-platform-for-product-synchronization)

## Decisions and risks

Keep Shopify writes disabled until an authorized development shop is identified. The Vercel Hobby quota cannot support a full month of continuous worker uptime.

## Next review

Plan deterministic regional pricing and localization approvals. Task details are in the accompanying task import file.

