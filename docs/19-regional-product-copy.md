# Regional product copy and multi-store delivery

Open **Pricing and localization** and choose a store at the top of the page.
The language and price settings both use that selection. Under **Product
language**, save the target market, then generate copy for existing products
if needed. Under **Store prices**, get a reference rate or enter a verified
rate, review the price preview and save. Optional adjustments are collapsed.
Review suggested wording in **Review product copy** below.
English rules cover the US, India, UK, Canada, Australia, New Zealand, Singapore,
UAE, South Africa and Ireland. The built-in vocabulary is editorial and has no
measured search volumes. New assignments and catalog edits create review drafts
for configured English markets. Use **Generate for existing listings** to backfill.
The current rules also rewrite supported apparel terms and descriptive openings
using only supplied product details. To refresh older pending suggestions, select
the store and use **Generate existing product copy**. Earlier suggestions can
be rejected. Unrecognized wording may remain unchanged and is flagged for review.

Germany, France, Spain, Italy, Japan, Brazil, Mexico and the Netherlands use
their local languages. Generate copy for a store or individual listing with the
optional AI provider, or submit merchant-written copy. AI requires the existing private localization
configuration, sends the selected title and description to OpenAI and may incur
charges. These markets do not generate automatically without a translation provider.

Owners and admins approve candidates in **Content review**. Manual overrides are
protected. Approval changes the local listing only. Shopify delivery requires a
separate explicit send. Changing a store market invalidates old regional candidates.

The **Review product copy** table shows original and suggested text, store,
market and status. Owners and admins can approve or reject pending suggestions
and delete approved or rejected reviews from the table after confirmation.
Deletion hides the review while retaining its audit record. Deleting an approved
review leaves the applied listing wording unchanged.

Bulk generation skips an existing current draft or reviewed copy for the same
listing, market, source wording and generation rules. Updating the source
wording or the generation rules can produce a fresh review. Existing reviews
stay in the table until they are deleted.

## Pricing

Choose a store under **Store pricing policy**. Select **Get reference exchange
rate** to load a dated Frankfurter reference rate for the workspace base currency
to the store currency, or enter a verified rate and source manually. Review the
rate, date, markup, fixed amount and rounding, then save. The reference rate is
not a live trading quote. Refresh and save it when needed.

New listings inherit the saved policy automatically. Select **Apply saved policy
to all store variants** to update existing listings in batches. Select **Replace
manual variant prices** and confirm if the saved policy should replace existing
manual prices for that store. Otherwise manual prices retain priority. The
Shopify destination review identifies each price's source and catalog base price.
The price is base price × rate × (1 + markup/100)
+ fixed amount, rounded to the currency's precision. Policies are versioned and
central price edits recalculate inherited prices.

## Multiple Shopify stores

Open a catalog product's **Regional listings**, then **Create/update across
stores**. Select connected live stores and choose whether to apply saved pricing
policies. Prepare the destinations, review their titles and variant prices, then
send the ready stores. Missing local listings are created during preparation.
Shopify delivery is queued per store and results can differ by destination.
Drafts are the default. Previously published products can be included explicitly
on their recorded channel. Existing Shopify identities and unknown variants are
protected by the publishing workflow. Review delivery status in the listing.

The `20261221100000_store_content_region` migration adds the optional store market
setting. Existing stores remain unconfigured until an owner or admin selects one.
