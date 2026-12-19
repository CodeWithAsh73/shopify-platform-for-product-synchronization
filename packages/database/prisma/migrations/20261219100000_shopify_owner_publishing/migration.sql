CREATE TABLE public.shopify_deliveries (
  listing_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  store_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  requested_by uuid NOT NULL,
  publication_id text,
  state text NOT NULL DEFAULT 'PENDING'
    CHECK (state IN ('PENDING','LEASED','PROCESSING','RETRY','VERIFIED','BLOCKED','SUPERSEDED')),
  dispatch integer NOT NULL DEFAULT 0 CHECK (dispatch >= 0),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz(6) NOT NULL DEFAULT now(),
  lease_until timestamptz(6),
  product_gid text,
  create_started boolean NOT NULL DEFAULT false,
  variant_map jsonb NOT NULL DEFAULT '{}'::jsonb,
  result text,
  FOREIGN KEY (organization_id,store_id,listing_id)
    REFERENCES public.product_listings(organization_id,store_id,id) ON UPDATE CASCADE,
  UNIQUE (organization_id,store_id,listing_id),
  UNIQUE (store_id,product_gid)
);
CREATE INDEX shopify_deliveries_due ON public.shopify_deliveries(state,available_at);
ALTER TABLE public.shopify_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shopify_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.shopify_deliveries TO relay_api;
GRANT UPDATE (revision,requested_by,publication_id,state,dispatch,attempts,available_at,lease_until,
  product_gid,variant_map,result,create_started) ON public.shopify_deliveries TO relay_api;
CREATE POLICY relay_read ON public.shopify_deliveries FOR SELECT TO relay_api USING (true);
CREATE POLICY relay_insert ON public.shopify_deliveries FOR INSERT TO relay_api WITH CHECK (true);
CREATE POLICY relay_update ON public.shopify_deliveries FOR UPDATE TO relay_api USING (true) WITH CHECK (true);
