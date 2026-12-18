# Delivery roadmap
Phase 0 foundation gate: repo inspection, pinned versions, lockfile, all apps launch locally, health, CI, .env.example, logging, initial schema plan. No live writes.
Phase 1 tenant/auth gate: sign-in, membership, role checks, org switch, cross-tenant tests, migrations reviewed and verified on isolated dev DB.
Phase 2 store gate: credential storage, mock OAuth and manual, token refresh, onboarding screens, webhook mock/verification. Real OAuth only if user configures approved dev app and shop.
Phase 3 catalog gate: create/import/edit/archive, options/variants/media, listing assignment and overrides, optimistic concurrency; draft-only.
Phase 4 synchronization gate: atomic outbox, dispatcher, idempotency/mapping, queues, fake Shopify two-store e2e, retries and reconciliation; live writes disabled.
Phase 5 localization/pricing gate: deterministic Decimal rules, FX snapshot, approvals, AI adapter fake/live only with privately configured approved keys; no fabricated content.
Phase 6 production readiness gate: UI QA, tests, monitoring, backups, load/queue tests, approved test-shop smoke, app distribution/compliance review. No production publication until owner signs off.
## Progress report template
- Phase and objective
- Files/changes
- Commands executed and actual results
- DB migration state/project (nonsecret)
- Mock vs live integration verification
- Untested items, blockers and risks
- Next safe scope
## Local run contract
Document actual commands (e.g. pnpm install; docker compose up -d redis; pnpm db:migrate with dev config; pnpm dev; pnpm lint; pnpm typecheck; pnpm test; pnpm build). Codex must implement scripts and verify them rather than asserting pre-existing commands. CI uses fake provider mode and disposable DB.
