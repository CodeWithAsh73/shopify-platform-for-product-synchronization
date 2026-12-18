# Catalog Relay — Project home

## Overview

A multi-tenant product information platform for independent Shopify stores. PostgreSQL owns the central catalog and regional overrides. Store synchronization is planned as asynchronous, version-aware delivery.

**Stage:** Foundation and initial catalog implemented. Supabase Dev is provisioned and migrated. A temporary Vercel frontend is deployed. External integration is pending.

**Repository:** [Private GitHub repository](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization)

## Completed

- Next.js dashboard, Express API, separate BullMQ worker and pnpm/Turborepo workspace.
- Supabase JWT verification, organization creation and tenant-scoped catalog access.
- Catalog creation, text edits, archiving, initial variants, revision snapshots and transactional outbox records.
- Local migration validation, typecheck, lint, 14 automated tests and production build.
- Private GitHub repository and CI configuration.
- [Temporary Vercel frontend](https://frontend-rust-ten-30.vercel.app) deployed successfully and dashboard returned HTTP 200.
- Supabase Catalog Relay Dev provisioned in Mumbai. Both reviewed migrations applied and RLS and browser-role grants verified.

## In progress

- Permanent Vercel project setup. Connect the private GitHub repository to the intended Vercel team and configure environment variables.
- Hosted environment configuration. Public Supabase settings are in the ignored local environment file. Server database connection strings remain to be configured privately.
- Notion project setup. This page and the task import file are prepared for import. Workspace writes are not yet verified.

## Future work

- Verify hosted authentication and tenant-isolated transactions after configuring server connections. Reconcile Prisma migration history before using Prisma migration deployment.
- Implement Shopify onboarding with encrypted credentials, OAuth state validation and fake transport tests.
- Add regional listing assignments, overrides and variant editing.
- Dispatch outbox events, implement synchronization, retries and reconciliation.
- Add regional pricing and localization with approvals.
- Deploy the API and worker on a persistent Node hosting service with Redis, then verify end-to-end behavior.

## Documentation

- [Product requirements](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/blob/main/docs/01-product-requirements.md)
- [Architecture](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/blob/main/docs/02-architecture.md)
- [Database contract](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/blob/main/docs/03-database.md)
- [API and integrations](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/blob/main/docs/04-api-and-integrations.md)
- [Security and testing](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/blob/main/docs/05-security-and-testing.md)
- [Delivery roadmap](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/blob/main/docs/06-delivery-roadmap.md)
- [UI reference](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/blob/main/docs/07-ui-reference.md)
- [Sources](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/blob/main/docs/08-sources.md)
- [Implementation progress](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/blob/main/docs/09-implementation-progress.md)
- [Deployment runbook](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/blob/main/docs/11-deployment-runbook.md)
- [Implementation prompt](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/blob/main/CODEX_PROMPT.md)
- [Design images and diagrams](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization/tree/main/assets)
- [Complete source and migrations](https://github.com/robinkamboj1600/shopify-platform-for-product-synchronization)

## Decisions and risks

Keep Shopify writes disabled until an authorized development shop is identified. The Vercel frontend needs a reachable API. BullMQ workers require persistent hosting and Redis.

## Next review

Connect Vercel to the intended team and configure the hosted environment. Validate the frontend against the API once it is hosted. Task details are in the accompanying task import file.

