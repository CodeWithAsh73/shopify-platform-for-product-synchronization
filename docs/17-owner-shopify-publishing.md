# Owner-managed Shopify connections and publishing

## Connect a store

In **Stores**, choose **Connect live store**. Owners and admins enter the
canonical `your-store.myshopify.com` domain, app client ID and client secret.
For an existing offline Admin API token, enter it as well. If it expires,
provide the refresh token and access-token expiry when available. Without a
refresh token, an expired or revoked token requires reconnection.

The owned-app option requests and renews a client-credentials token. Shopify
only supports this grant when the app and store belong to the same Shopify
organization. Other merchants need an appropriately distributed and installed
app and an authorized offline token. Grant `write_products` and, for channel
publication, `write_publications`.

The backend verifies the shop identity and product permission. Credentials are
encrypted with the backend-only key and are never returned by the API. The
dashboard clears secret fields after submission. Reconnect replaces the
credentials; disconnect clears them. A supplied client secret is used for
renewal when the corresponding grant supports it. Keep HTTPS and the stable
backend credential key configured.

## Send a product

Create or edit a catalog product, open **Regional listings**, and assign the
live store. Review the regional title, description and variant prices. Choose
**Send to Shopify** as an owner or admin. **Send draft** creates or updates an
unpublished draft. For a visible product, choose a publication and explicitly
approve activation. Existing channel settings can affect visibility elsewhere.
The dialog shows the delivery state. Each changed revision requires a new
request.

If a mapped product was manually deleted in Shopify, send the listing as a
draft to recreate it. The worker first checks the stable listing identity for
an existing replacement, then records the new product and variant IDs after
verification. An uncertain create remains blocked for reconciliation. For bulk
delivery, select **Send previously published products as drafts** when needed.
An active product still requires a channel update. Recreated products remain
drafts until explicitly approved for publication.

Sending an unchanged revision checks Shopify again. The bulk dialog shows each
store's delivery state and reports blocked or superseded deliveries.

The worker processes durable requests through BullMQ. It checks membership,
store authorization and the current revision before delivery. Product and
variant identity metafields support recovery. Unrecognized variants are
preserved. An uncertain create is reconciled before any further creation;
unresolved identities require manual review. A disconnected store, missing
permission or stale revision blocks delivery. Existing one-off deliveries
without a stored mapping require manual review before using this workflow.

## Configuration and limits

Apply the reviewed `20261219100000_shopify_owner_publishing` migration to the
approved development database and reconcile Prisma history. Set
`SHOPIFY_OWNER_PUBLISH_ENABLED=true` on the backend to expose the publishing
action. The worker requires Redis, `SHOPIFY_REFRESH_ORIGIN` and
`SHOPIFY_REFRESH_SECRET`. The backend requires `SHOPIFY_CREDENTIAL_KEY`.
Keep `SHOPIFY_TRANSPORT=mock` and `LIVE_SHOPIFY_WRITES=false` for the existing
simulation path. Live publishing uses the separate owner-approved queue.

This workflow manages title, description, named variant options, SKU
and price. Existing Shopify option names and structure must match before an
update can be sent. Media, inventory, collections and automatic propagation after edits
remain outside this workflow. Channel publication requires a compatible Shopify
app and store permissions. Live mutations require the owner's explicit request.
