-- The runtime already has column grants for label, sku and price.
-- Restrict both old and new rows to the product locked by this transaction.
CREATE POLICY relay_variant_edit ON public.product_variants FOR UPDATE TO relay_api
  USING (
    organization_id::text = current_setting('relay.edit_organization', true)
    AND product_id::text = current_setting('relay.edit_product', true)
  )
  WITH CHECK (
    organization_id::text = current_setting('relay.edit_organization', true)
    AND product_id::text = current_setting('relay.edit_product', true)
  );
