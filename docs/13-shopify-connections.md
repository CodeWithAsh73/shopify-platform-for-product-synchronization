# Shopify store connections

## What runs in Dev

Open Stores in an owner or admin workspace. Simulation is the default. Use a fictional domain such as sample-store.myshopify.com. The server supplies test credentials. It does not send a Shopify request in simulation. Members can view store status. Only owners and admins may connect, verify, reconnect or disconnect.

An initial simulated expiring OAuth token lasts four minutes so that the next renewal pass can exercise the five-minute threshold. Simulated replacements last one hour. The existing-token simulator can reproduce revoked authorization, a wrong shop or a missing product permission. Disconnect clears the saved grant, retains the store identity and invalidates outstanding refresh work. It does not uninstall the merchant's app.

## Choose the authorization method

| Connection | Behavior |
| --- | --- |
| Expiring OAuth | Default for new installations. Request expiring=1, store both deadlines and rotate both credentials together. |
| Non-expiring OAuth | Explicit opt-in for an eligible older custom installation. Omit the expiring request flag. Honor any actual expiration Shopify returns. Never downgrade a failed refresh. |
| Existing legacy token | Verify shop identity and product scopes with the supplied offline token. Its expiry cannot be inferred. Reconnect manually if revoked. No webhook secret is inferred. |
| Owned app | Use the client credentials grant only for the configured organization and matching store owned by the app developer. Reissue when due. |

Shopify requires expiring offline tokens for new custom and merchant-created apps from December 1, 2026. Older eligible custom installations may retain non-expiring grants. Do not offer legacy access to public apps. Review [Shopify's rule](https://shopify.dev/changelog/posts/expiring-offline-access-tokens-required-for-new-custom-apps-as-of-december-1-2026) and [migration guidance](https://shopify.dev/docs/apps/build/authentication-authorization/migrate-to-expiring-offline-access-tokens) before onboarding a merchant. A legacy option does not override Shopify eligibility. Do not attempt to reverse an installation already migrated to expiring credentials.

## Authorization and storage

The organization-scoped API lives under /api/v1/organizations/{id}/stores. The list excludes credential material. Connections use POST connect/oauth followed by connect/complete, connect/manual or connect/client. Verify and disconnect use POST {storeId}/verify and {storeId}/disconnect. Changes require the expected revision of the current connection.

The backend validates a single canonical myshopify.com domain, verifies HMAC and callback freshness and claims a one-time state bound to organization, actor, shop and grant choice. The callback at /api/v1/shopify/oauth/callback stores a sealed code and redirects to the fixed frontend. The initiating browser finishes through an authenticated request. State expires after ten minutes. The exchange runs outside a database transaction. Shopify GraphQL 2026-10 verifies the shop identity and write_products permission. A separate simulated namespace prevents test connections from reserving live identities.

AES-256-GCM seals credential payloads with a fresh nonce. Associated data identifies the tenant, store, mode and transport. Keep the key stable and outside the repository. Before rotation, provision another key version, support decryption of existing rows, re-encrypt and validate all rows, then retire the old key. Replacing the sole key directly makes earlier connections unreadable.

## Renewal

The worker calls the fixed internal API every minute using an independent backend-only secret. The API selects up to eight due connections, scoped by tenant, store and transport, with two concurrent checks. It checks owner membership and reserves each renewal using a 45-second lease and credential revision. A stale response cannot restore a disconnected grant. A rotated pair is saved before the follow-up metadata check. Transient failure delays retry. Expired or rejected authorization requires reconnection. Non-expiring grants have no renewal deadline. The worker receives counts only.

The daemon is subject to Hobby quotas. A stopped daemon cannot renew tokens. Verify on demand also checks expiry. Before live synchronization, ensure continuous capacity, monitor failures, add expired-attempt retention and require a fresh authorization check in the sync worker.

## Deployment

Supabase Dev recorded store_connections as 20261218112224. Prisma recorded 20261218120000_store_connections via resolve after the same SQL was applied. The new tables have RLS. Browser roles have no direct table access.

Use the backend-only SHOPIFY_CREDENTIAL_KEY and a separate SHOPIFY_REFRESH_SECRET shared by the backend and worker. The worker needs SHOPIFY_REFRESH_ORIGIN. Configure a trusted HTTPS API origin. Keep the frontend free of both secrets.

Live operation requires a separately authorized store and app. Use SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET and the exact HTTPS SHOPIFY_CALLBACK_URL. For eligible older custom connections, set SHOPIFY_LEGACY_ORG and SHOPIFY_LEGACY_DOMAIN explicitly. Use SHOPIFY_OWNED_ORG and SHOPIFY_OWNED_DOMAIN only for the owned app grant. Disable provider query logging at the proxy, verify the live OAuth redirect and app distribution, and test revocation before rollout. Publishing, webhook registration and product synchronization are outside this phase. Keep LIVE_SHOPIFY_WRITES=false.

## Named development store eligibility

The backend supports a private, read-only eligibility check for
`3dproductt.myshopify.com`. Configure `SHOPIFY_DEV_CLIENT_KEY` and
`SHOPIFY_DEV_CLIENT_SECRECT` on the backend. The private worker credential
protects the check. It requests a client-credentials grant and verifies the
shop identity and product scope. The token is never returned or persisted.
Shopify requires the app and store to belong to the same Shopify organization
for this grant. A successful check does not enable live synchronization.

## One-time development draft

The private development draft operation targets only `3dproductt.myshopify.com`
and the workspace configured in `SHOPIFY_DEV_ORG_ID`. It creates a central
draft with Small and Large variants, records the listing and a durable intent,
and creates an unpublished Shopify draft. The operation verifies the Shopify
product, option values, prices and SKUs by reading them back. The verified
product and variant IDs are recorded in an immutable outbox record.

The endpoint requires the private backend credential and an owner in the
configured workspace. Repeated calls reconcile the existing intent by handle
and identity metafield. An unconfirmed create never triggers another create.
Review an unresolved intent manually. This operation does not enable general
live synchronization or publication. The worker continues to process
simulated listings only.
