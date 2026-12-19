# Regional listings

## Working with drafts

Create a product in Catalog, add named variants with a SKU and base price, then choose Listings on the product row. Regional listings also opens from the sidebar. Pick one or more connected stores and choose Assign selected. Assignment creates a draft for each destination. Repeating the same assignment leaves existing drafts intact.

Open Edit to override a title, description or individual variant price. Preview changes shows the effective store values before saving. Uncheck an override to resume inheritance. A blank local description and a local price of zero are explicit choices. Disable a draft to pause it without losing its work. Disconnected stores retain their drafts. A store with another currency needs an explicit local price per variant until pricing rules are available.

Owners, admins and managers can edit. Viewers can preview. No operation publishes, registers a webhook or calls Shopify. The Stores simulation and live transport use separate store identities.

## Express API

Routes are relative to `/api/v1/organizations/{orgId}/products`. Use an authenticated session. The server resolves membership and scopes product, store, listing and variant references to the organization.

| Method and path | Behavior |
| --- | --- |
| PATCH /{productId} | Send title, description and expectedRevision. Optional variants contain label, sku and decimal price. Include an existing id to edit, omit id to add. Omitting an existing row preserves it. |
| GET /{productId}/listings | Returns the product revision and effective drafts with inherited and overridden values, currency, status, desired and applied revision. |
| POST /{productId}/assign | Send productRevision and 1 to 50 distinct storeIds. Returns 201 with the number created or 200 for an existing selection. |
| PATCH /{productId}/listings/{listingId} | Send productRevision, expectedRevision and any changed fields. Optional fields are enabled, titleOverride, descriptionOverride and prices. Each price has variantId and a decimal string or null. Send the store currency with price changes. |

Omitted overrides stay unchanged. Explicit null resets an override. All amounts use decimal strings with up to six fractional digits. A stale revision returns 409. Invalid input returns 422. Unauthorized workspace access returns 404 and unauthorized roles receive 403 on writes. Client publication state and applied revisions are rejected.

## Persistence and safety

Variant updates require a matching organization ID and product ID in transaction-local PostgreSQL settings. Express sets these only after checking membership and locking the selected product. PostgreSQL clears the settings when the transaction ends. The API can update variant labels, SKUs and prices only. The migration test verifies stored values, rejection outside the lock scope and isolation after commit.

The product row serializes assignments and regional edits with central changes. Unique constraints prevent duplicate destinations. Composite foreign keys keep price references inside the listing's product and tenant. A product change advances each assigned draft. The transaction records immutable snapshots, audit entries and outbox events using listing ID and desired revision as the event identity. Archiving disables the drafts. The API cannot delete variants or change publication state.

The outbox dispatcher and Shopify synchronization are separate work. An applied revision of zero means no confirmed downstream application. A future worker must recheck the active tenant, transport, connection, listing state, latest revision, price readiness and publication approval before delivery.
