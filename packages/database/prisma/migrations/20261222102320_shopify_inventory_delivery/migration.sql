-- Store the explicit inventory request and its compare-and-set plan for retries.
ALTER TABLE public.shopify_deliveries
  ADD COLUMN inventory_request jsonb,
  ADD COLUMN inventory_plan jsonb;
GRANT UPDATE (inventory_request, inventory_plan) ON public.shopify_deliveries TO relay_api;
