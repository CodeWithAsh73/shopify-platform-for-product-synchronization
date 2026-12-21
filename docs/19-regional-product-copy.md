# Regional product copy

Open **Pricing and localization** and find **Regional product copy**. Select each
store and save its target market as United States or India. The target market is
explicit because a store's currency does not establish its audience. Both
markets currently use English.

Assign catalog products to the stores, then choose **Generate for existing
listings** for each store to backfill review drafts. New assignments and catalog
edits generate review candidates automatically for connected, enabled listings
with a saved market. Generation uses the central product title and description.
For example, “Blue mobile phone” becomes “Blue cell phone” for the US and remains
“Blue mobile phone” for India. Unmatched wording is retained. A missing description
uses the localized title. The built-in vocabulary is editorial and does not
include measured search volumes or live keyword research.

Owners and admins review candidates in **Content review**. Approval creates a
regional override and advances the listing revision. Manual overrides are
protected from replacement. Generate a new candidate after a product or listing
change, or after changing the store's target market. Existing Shopify products
remain unchanged until the owner explicitly sends the listing through Shopify
publishing. Review can be paged for larger catalogs.

Optional AI generation is available on an individual listing when the existing
localization AI settings are enabled. Clicking it sends the selected central
title and description to the configured OpenAI model and may incur charges.
AI output also requires review. Automatic generation uses the built-in rules
and makes no external calls.

The `20261221100000_store_content_region` migration adds a nullable target market
to stores. Existing stores have generation disabled until an owner or admin
chooses a market. RLS and browser restrictions remain in place.

Further reading: [Shopify ecommerce localization](https://www.shopify.com/in/enterprise/blog/ecommerce-localization)
and [Shopify product description guidance](https://www.shopify.com/ca/enterprise/blog/seo-product-descriptions).
