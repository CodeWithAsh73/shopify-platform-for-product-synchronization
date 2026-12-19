# Simulated store synchronization

## Review a delivery

Connect a simulated store, create a product and assign a regional draft. Open **Synchronization**. Each row represents one requested listing revision. Expand it for the simulated product identifier, the latest verified time and up to ten recent attempts. Applied and desired revisions describe the current listing. The label describes this particular job. A check never publishes a draft.

A viewer can inspect jobs. An owner, admin or manager can reconcile the current revision or retry a blocked, failed or mismatched revision. Reconcile compares saved store data to the intended draft without repairing it. Retry requests a fresh delivery after the issue has been addressed. Missing mapped products require review and are never recreated automatically. Pause or resume a draft in Regional listings. Reconnect a disconnected store before retrying. When currencies differ, enter a local price for every variant.

## Delivery and recovery

- Express saves a listing snapshot and outbox event in the same transaction as the catalog change. Product events remain a separate record. Each affected store already has its own listing event, so processing product events again would duplicate the work.
- The existing worker polls the private API every 30 seconds when idle and five seconds after a batch. PostgreSQL leases up to eight due simulation events for two minutes with row locks. The worker confirms the handoff after BullMQ accepts the batch. Queue messages carry only event, tenant, listing and store IDs, revision and dispatch number.
- An expired lease is eligible again even if Redis lost the job. The event ID and dispatch number identify each queue job. Old dispatch numbers cannot finish a replacement job. One consumer processes jobs in the existing worker. The API uses a separate pool capped at one database connection per instance for private dispatch requests. A row lock on the destination store and a cooldown limit writes to one per second per store.
- The API checks the originating editor's membership and role, product and store identity, desired revision, simulated transport, credentials, expiry, product scope and regional price coverage. It rejects stale revisions. A paused draft makes no changes. An archive updates an existing simulated product only when authorized and connected. It never deletes anything.
- The mock destination is a PostgreSQL table. Its scoped product mapping contains variants keyed by stable master IDs. Unrecognized variants remain unchanged. Each mock write and readback is local to the database. Only a match advances the applied revision. A timeout fixture records a write without confirmation so the next attempt can recover by lookup.
- BullMQ retries unconfirmed API calls three times including the initial call. Simulated throttling, timeout and availability failures use a separate five-attempt limit with exponential delay and jitter. After that, manual retry is required. Infrastructure outages can keep causing lease recovery until the service returns. Review capacity before relying on unattended delivery.

## API

Use the signed-in workspace session with paths relative to `/api/v1/organizations/{id}/sync`.

| Request | Result |
| --- | --- |
| GET /jobs | Up to 25 newest jobs with attempt details. Supply the returned next ID as the before query parameter. |
| POST /jobs/{jobId}/reconcile | Queue a read-only comparison of the current simulated draft. |
| POST /jobs/{jobId}/retry | Queue a fresh attempt for a failed, blocked or mismatched current revision. |

Both actions return HTTP 202 when accepted and create audit entries. Refresh when a concurrent action returns 409. The dashboard polls while open. Internal claim, acknowledgement and delivery endpoints require the existing private worker credential. The worker has no database connection. The API and worker require mock transport with live writes disabled.

## Limits

The API allows up to 12 seconds to acquire a transaction slot when user saves overlap with simultaneous worker deliveries. Database errors log the Prisma code where available. Requests never include credentials or product contents in the queue.

GitHub Actions runs a separate Redis 7 service for the two-store worker test. To run it locally, set `RELAY_TEST_REDIS_URL` to a disposable Redis service before running `pnpm test`. It uses a unique queue name and the private Express routes with an in-memory database. The regular suite runs without Redis.

This milestone handles simulated store drafts only. Live Shopify product mutations, external media transfer, webhook handling, inventory and publication remain outside the delivery path. A real adapter will need separate authorization, external requests outside transactions, and independent remote readback. Only the standalone server can host sockets. This dashboard uses HTTP polling on Vercel.

Run `pnpm db:validate`, `pnpm db:generate`, `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`. The [synchronization tests](../tests/sync.test.ts) exercise the checked-in migrations and restricted database role in an isolated PostgreSQL instance. See the [deployment runbook](11-deployment-runbook.md) for daemon quota and migration history.
