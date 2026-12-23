# Product options and variants

In the catalog, create or edit a product and enter option names and comma-separated
values. For example, enter Size with `S, M, L` and Color with `Red, Black`.
Choose **Generate variants** to create the six combinations. Enter a SKU and base
price for each row, then save. A default price can be supplied for new rows.

The editor supports up to three options and 100 combinations. Existing variant
IDs, prices and SKUs are retained when adding values. When adding a dimension,
existing variants retain their IDs on the first value of that dimension.
To remove Grey and add XXL, remove `Grey` from Color, add `XXL` to Size, then
choose **Generate variants**. Review the removal list, enter prices for new
variants and confirm the save. Removing an entire option combines equivalent
rows and keeps the first variant in the current order. Retired variants and
their regional prices remain in the database for history.

The catalog and listing snapshots retain the option names and values. New Shopify
drafts use the named options. Updating a Shopify product can add values to its
existing options and create variants. To apply removals or option structure
changes, send the updated regional listing to Shopify. The backend checks the
previous delivery and only omits Shopify variants explicitly retired in the
catalog and matched to their recorded Shopify IDs. If the product contains
unmanaged variants, option replacement is blocked for review. Shopify removes
the inventory records associated with deleted variants. Sending remains an
explicit owner or admin action.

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
