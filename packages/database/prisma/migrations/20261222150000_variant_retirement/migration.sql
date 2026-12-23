-- Keep retired variant identities and regional overrides for audit and delivery reconciliation.
-- The original label moves here so an active variant can reuse it.
ALTER TABLE public.product_variants ADD COLUMN retired_label text;
GRANT UPDATE (retired_label) ON public.product_variants TO relay_api;
