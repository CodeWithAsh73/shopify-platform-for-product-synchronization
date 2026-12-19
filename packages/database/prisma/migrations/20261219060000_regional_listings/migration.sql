-- One draft per product and store. Scope price references to the same product on both sides.
CREATE UNIQUE INDEX variant_tenant_product_id ON product_variants(organization_id,product_id,id);
GRANT UPDATE (label,sku,price) ON public.product_variants TO relay_api;

CREATE TABLE product_listings (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  product_id uuid NOT NULL,
  store_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  publication_state text NOT NULL DEFAULT 'DRAFT' CHECK (publication_state = 'DRAFT'),
  desired_revision integer NOT NULL DEFAULT 1 CHECK (desired_revision > 0),
  applied_revision integer NOT NULL DEFAULT 0 CHECK (applied_revision BETWEEN 0 AND desired_revision),
  title_override text CHECK (length(trim(title_override)) BETWEEN 1 AND 200),
  description_override text CHECK (length(description_override) <= 10000),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (organization_id,product_id,store_id),
  UNIQUE (organization_id,product_id,id),
  FOREIGN KEY (organization_id,product_id) REFERENCES products(organization_id,id) ON UPDATE CASCADE,
  FOREIGN KEY (organization_id,store_id) REFERENCES stores(organization_id,id) ON UPDATE CASCADE
);
CREATE INDEX listings_by_store ON product_listings(organization_id,store_id);

CREATE TABLE listing_prices (
  organization_id uuid NOT NULL,
  product_id uuid NOT NULL,
  listing_id uuid NOT NULL,
  variant_id uuid NOT NULL,
  currency varchar(3) NOT NULL,
  price numeric(20,6) CHECK (price >= 0),
  PRIMARY KEY (listing_id,variant_id),
  FOREIGN KEY (organization_id,product_id,listing_id) REFERENCES product_listings(organization_id,product_id,id) ON UPDATE CASCADE,
  FOREIGN KEY (organization_id,product_id,variant_id) REFERENCES product_variants(organization_id,product_id,id) ON UPDATE CASCADE
);
CREATE INDEX prices_by_variant ON listing_prices(organization_id,product_id,variant_id);

CREATE TABLE listing_versions (
  organization_id uuid NOT NULL,
  product_id uuid NOT NULL,
  listing_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  product_revision integer NOT NULL CHECK (product_revision > 0),
  actor_id uuid NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (listing_id,revision),
  FOREIGN KEY (organization_id,product_id,listing_id) REFERENCES product_listings(organization_id,product_id,id) ON UPDATE CASCADE
);

DO $access$
DECLARE
  t text;
  browser_role text;
BEGIN
  FOREACH t IN ARRAY ARRAY['product_listings','listing_prices','listing_versions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC',t);
    FOR browser_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I',t,browser_role);
    END LOOP;
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO relay_api',t);
    EXECUTE format('CREATE POLICY relay_read ON public.%I FOR SELECT TO relay_api USING (true)',t);
    EXECUTE format('CREATE POLICY relay_insert ON public.%I FOR INSERT TO relay_api WITH CHECK (true)',t);
    IF t <> 'listing_versions' THEN
      EXECUTE format('CREATE POLICY relay_update ON public.%I FOR UPDATE TO relay_api USING (true) WITH CHECK (true)',t);
    END IF;
  END LOOP;
END
$access$;
GRANT UPDATE(enabled,desired_revision,title_override,description_override,updated_at) ON product_listings TO relay_api;
GRANT UPDATE(price,currency) ON listing_prices TO relay_api;
