# Product options and variants

In the catalog, create or edit a product and enter option names and comma-separated
values. For example, enter Size with `S, M, L` and Color with `Red, Black`.
Choose **Generate variants** to create the six combinations. Enter a SKU and base
price for each row, then save. A default price can be supplied for new rows.

The editor supports up to three options and 100 combinations. Existing variant
IDs, prices and SKUs are retained when adding values. When adding a dimension,
existing variants retain their IDs on the first value of that dimension.
When replacing a value used by an existing variant, choose its replacement before
generating. Conflicting combinations are blocked. Existing single-label products
appear with an Option field and can be edited into named options.

The catalog and listing snapshots retain the option names and values. New Shopify
drafts use the named options. Updating a Shopify product can add values to its
existing options and create variants without deleting unknown variants. Changes
to the number or names of options on an already delivered Shopify product require
manual review before sending. Sending remains an explicit owner or admin action.

The reviewed migration is `20261219110000_product_options`. It adds empty arrays
for existing records, preserving their original labels and identities. Browser
database roles remain restricted. Tests use simulated Shopify responses.
# Variant ordering

The catalog saves each variant's position. Use the up and down arrows in the
product editor to change the order. Enter option values in the desired order
when generating combinations, for example `S, M, L` or `32, 33, 34`.
Regional previews and Shopify delivery use the saved positions.

The variant positions migration initializes older products using common size
order and numeric order where possible, with a stable label fallback. Review
older products whose original ordering was never recorded. Shopify option
values and variant positions are updated during an explicit delivery. Products
with unmanaged Shopify variants require review if reordering would affect them.
