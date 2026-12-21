-- Empty arrays retain the existing single-label representation for older products.
ALTER TABLE public.products ADD COLUMN option_names text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.product_variants ADD COLUMN option_values text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.products ADD CONSTRAINT product_option_names_limit CHECK (cardinality(option_names) <= 3);
ALTER TABLE public.product_variants ADD CONSTRAINT variant_option_values_limit CHECK (cardinality(option_values) <= 3);
GRANT UPDATE (option_names) ON public.products TO relay_api;
GRANT UPDATE (option_values) ON public.product_variants TO relay_api;
