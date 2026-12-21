-- The target market is explicit. Currency alone does not identify a market.
ALTER TABLE public.stores ADD COLUMN content_region text;
ALTER TABLE public.stores ADD CONSTRAINT stores_content_region_check
  CHECK (content_region IS NULL OR content_region IN
    ('US','IN','GB','CA','AU','NZ','SG','AE','ZA','IE','DE','FR','ES','IT','JP','BR','MX','NL'));
GRANT UPDATE (content_region) ON public.stores TO relay_api;
