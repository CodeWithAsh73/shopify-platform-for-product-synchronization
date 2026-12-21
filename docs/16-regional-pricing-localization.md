# Regional pricing and localization

For current store market settings, reference-rate lookup, automatic variant
pricing and multi-store delivery, see [Regional product copy and multi-store delivery](19-regional-product-copy.md).

Open Pricing and localization in the workspace dashboard.

## Pricing

Owners and admins configure a versioned store policy with the base currency, store currency, exchange rate, source, observation timestamp, percentage markup, fixed markup in store currency and rounding mode. A reference rate can be fetched on request or entered manually.

The calculation is base price multiplied by the rate, then multiplied by one plus the percentage divided by 100, then increased by the fixed markup. Decimal arithmetic rounds once to the supported currency's minor units. Supported currencies are USD, EUR, GBP, INR, CAD, AUD, JPY and KWD. Half-up, up and down rounding are available. Values that exceed the database precision require correction.

Select a listing and apply the current store policy. The listing stores an immutable copy of the policy version and recalculates inherited prices on central edits. Existing manual variant overrides take priority, including zero. Saving a new store policy leaves previously applied listings unchanged until a merchant applies the new version. Currency mismatches require a matching policy or manual prices. Applying a policy creates a listing revision, audit entry and outbox event together.

## Localization

Select a listing and Spanish or French. Generate a sample translation for supported exact phrases, or submit merchant-entered text. An owner or admin reviews the source and candidate before approval. Approval checks the product and listing revisions and preserves manual regional content. Previously approved translations can be replaced when the current content still matches an approved candidate. Rejecting a candidate leaves the listing unchanged.

Translations use the central title and description as source facts. The template version, provider, source, candidate and review decision are stored. Central changes do not automatically regenerate translations. Review and generate a new candidate when the source changes.

Optional AI generation is disabled by default. To enable it, privately configure LOCALIZATION_AI_ENABLED=true, LOCALIZATION_AI_MODEL and OPENAI_API_KEY on the backend. This sends the selected product title and description to the OpenAI Responses API and can incur charges. Owners and admins can request generation. The response is validated and still requires approval. No AI provider is used for pricing. Configure an appropriate model and spending controls before enabling it.

## API and safety

Routes are relative to /api/v1/organizations/{id}/regional. GET / returns store policies, recent listings and candidates. PUT /stores/{storeId}/policy accepts expectedVersion and policy. POST /products/{productId}/listings/{listingId}/pricing accepts productRevision, expectedRevision and policyVersion. POST to the same listing's /candidates accepts productRevision, expectedRevision, locale and optional translation or provider. POST /candidates/{id}/approve or /reject reviews a candidate.

All routes verify workspace membership. Viewers have read access. Store policies and approvals require an owner or admin. Listing application and candidate submission allow editors. Live Shopify delivery requires a separate owner or admin action. The listing relay receives the effective prices and approved text through its existing versioned outbox.

The migration enables RLS on both new tables and blocks direct browser access. The API uses restricted database grants. See the deployment runbook for migration history and verification.
