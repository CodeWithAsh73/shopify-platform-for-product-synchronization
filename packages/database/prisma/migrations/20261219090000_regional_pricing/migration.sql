ALTER TABLE product_listings ADD COLUMN pricing_policy jsonb;
CREATE TABLE regional_policies (
 organization_id uuid NOT NULL, store_id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 policy jsonb NOT NULL CHECK(jsonb_typeof(policy)='object'), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,store_id),
 FOREIGN KEY(organization_id,store_id) REFERENCES stores(organization_id,id)
);
CREATE TABLE localization_candidates (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL, product_id uuid NOT NULL, listing_id uuid NOT NULL,
 product_revision integer NOT NULL, listing_revision integer NOT NULL, locale text NOT NULL,
 template_version text NOT NULL, provider text NOT NULL, source jsonb NOT NULL, candidate jsonb NOT NULL,
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','APPROVED','REJECTED')),
 created_by uuid NOT NULL, reviewed_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,product_id,listing_id) REFERENCES product_listings(organization_id,product_id,id)
);
CREATE INDEX localization_listing ON localization_candidates(organization_id,listing_id,created_at);
ALTER TABLE regional_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE localization_candidates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON regional_policies,localization_candidates FROM PUBLIC;
DO $access$ DECLARE r text; BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
 EXECUTE format('REVOKE ALL ON regional_policies,localization_candidates FROM %I',r);
 END LOOP;
END $access$;
GRANT SELECT,INSERT ON regional_policies,localization_candidates TO relay_api;
GRANT UPDATE(version,policy,updated_at) ON regional_policies TO relay_api;
GRANT UPDATE(state,reviewed_by) ON localization_candidates TO relay_api;
GRANT UPDATE(pricing_policy) ON product_listings TO relay_api;
CREATE POLICY relay_read ON regional_policies FOR SELECT TO relay_api USING(true);
CREATE POLICY relay_insert ON regional_policies FOR INSERT TO relay_api WITH CHECK(true);
CREATE POLICY relay_update ON regional_policies FOR UPDATE TO relay_api USING(true) WITH CHECK(true);
CREATE POLICY relay_read ON localization_candidates FOR SELECT TO relay_api USING(true);
CREATE POLICY relay_insert ON localization_candidates FOR INSERT TO relay_api WITH CHECK(true);
CREATE POLICY relay_update ON localization_candidates FOR UPDATE TO relay_api USING(true) WITH CHECK(true);
