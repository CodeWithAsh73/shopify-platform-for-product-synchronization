-- Listing events double as durable jobs. A lease covers both enqueue and lost Redis work.
ALTER TABLE outbox_events
  ADD COLUMN dispatch_no integer NOT NULL DEFAULT 0 CHECK (dispatch_no >= 0),
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ADD COLUMN check_only boolean NOT NULL DEFAULT false,
  ADD COLUMN last_result text,
  ADD COLUMN dispatched_at timestamptz(6);
CREATE UNIQUE INDEX event_tenant_id ON outbox_events(organization_id,id);
CREATE INDEX event_history ON outbox_events(organization_id,created_at,id);
CREATE UNIQUE INDEX listing_destination ON product_listings(organization_id,store_id,id);
ALTER TABLE stores ADD COLUMN sync_after timestamptz(6);
ALTER TABLE product_listings ADD COLUMN verified_sync_at timestamptz(6);

CREATE TABLE sync_attempts (
  organization_id uuid NOT NULL,
  event_id uuid NOT NULL,
  dispatch_no integer NOT NULL CHECK (dispatch_no > 0),
  result text NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id,dispatch_no),
  FOREIGN KEY (organization_id,event_id) REFERENCES outbox_events(organization_id,id) ON UPDATE CASCADE
);
-- A persistent fake destination. No tokens, activation status or live Shopify IDs.
CREATE TABLE simulated_products (
  organization_id uuid NOT NULL,
  store_id uuid NOT NULL,
  listing_id uuid PRIMARY KEY,
  external_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  document jsonb NOT NULL CHECK (jsonb_typeof(document)='object' AND document ? 'status' AND document->>'status' IN ('DRAFT','ARCHIVED')),
  UNIQUE(organization_id,store_id,external_id),
  FOREIGN KEY (organization_id,store_id,listing_id)
    REFERENCES product_listings(organization_id,store_id,id) ON UPDATE CASCADE
);
ALTER TABLE sync_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE simulated_products ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE sync_attempts,simulated_products FROM PUBLIC;
DO $access$
DECLARE r text;
BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.sync_attempts, public.simulated_products FROM %I',r);
  END LOOP;
END
$access$;
GRANT SELECT,INSERT ON sync_attempts, simulated_products TO relay_api;
GRANT UPDATE(revision,document) ON simulated_products TO relay_api;
GRANT UPDATE(sync_after) ON stores TO relay_api;
GRANT UPDATE(applied_revision,verified_sync_at) ON product_listings TO relay_api;
GRANT UPDATE(state,available_at,dispatch_no,attempts,check_only,last_result,dispatched_at)
  ON outbox_events TO relay_api;
CREATE POLICY relay_dispatch ON outbox_events FOR UPDATE TO relay_api
  USING (type LIKE 'listing.%' AND payload->>'simulation'='true')
  WITH CHECK (type LIKE 'listing.%' AND payload->>'simulation'='true');
CREATE POLICY relay_read ON sync_attempts FOR SELECT TO relay_api USING (true);
CREATE POLICY relay_insert ON sync_attempts FOR INSERT TO relay_api WITH CHECK (true);
CREATE POLICY relay_read ON simulated_products FOR SELECT TO relay_api USING (true);
CREATE POLICY relay_insert ON simulated_products FOR INSERT TO relay_api
  WITH CHECK (EXISTS (SELECT 1 FROM stores s WHERE s.id=store_id AND s.organization_id=simulated_products.organization_id AND s.simulation));
CREATE POLICY relay_update ON simulated_products FOR UPDATE TO relay_api
  USING (EXISTS (SELECT 1 FROM stores s WHERE s.id=store_id AND s.organization_id=simulated_products.organization_id AND s.simulation))
  WITH CHECK (EXISTS (SELECT 1 FROM stores s WHERE s.id=store_id AND s.organization_id=simulated_products.organization_id AND s.simulation));
