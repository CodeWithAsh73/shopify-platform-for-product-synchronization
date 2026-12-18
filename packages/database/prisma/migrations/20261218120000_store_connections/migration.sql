-- Store connections are isolated by tenant and transport. Mock shops cannot reserve real domains.
CREATE TABLE stores (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON UPDATE CASCADE,
  domain text NOT NULL,
  simulation boolean NOT NULL,
  shop_gid text NOT NULL,
  name text NOT NULL,
  currency varchar(3) NOT NULL,
  mode text NOT NULL CHECK (mode IN ('oauth', 'manual', 'client')),
  status text NOT NULL CHECK (status IN ('connected','disconnected','reconnect')),
  scopes text[] NOT NULL,
  verified_at timestamptz(6) NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, domain, simulation)
);
CREATE UNIQUE INDEX stores_live_domain ON stores(domain) WHERE NOT simulation;
CREATE UNIQUE INDEX stores_live_identity ON stores(shop_gid) WHERE NOT simulation;

CREATE TABLE store_credentials (
  store_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  envelope text,
  key_version integer NOT NULL DEFAULT 1,
  expires_at timestamptz(6),
  refresh_until timestamptz(6),
  lease_until timestamptz(6),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  FOREIGN KEY (organization_id,store_id) REFERENCES stores(organization_id,id) ON UPDATE CASCADE
);
CREATE TABLE store_oauth_attempts (
  state_hash text PRIMARY KEY,
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  domain text NOT NULL,
  simulation boolean NOT NULL,
  expected_revision integer NOT NULL,
  expires_at timestamptz(6) NOT NULL,
  sealed_code text,
  consumed boolean NOT NULL DEFAULT false,
  FOREIGN KEY (organization_id,user_id) REFERENCES organization_members(organization_id,user_id) ON UPDATE CASCADE
);
CREATE INDEX store_oauth_attempts_expires ON store_oauth_attempts(expires_at);
CREATE INDEX store_oauth_attempts_member ON store_oauth_attempts(organization_id,user_id);

DO $access$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stores','store_credentials','store_oauth_attempts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    END IF;
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO relay_api', t);
    EXECUTE format('CREATE POLICY relay_read ON public.%I FOR SELECT TO relay_api USING (true)', t);
    EXECUTE format('CREATE POLICY relay_insert ON public.%I FOR INSERT TO relay_api WITH CHECK (true)', t);
    EXECUTE format('CREATE POLICY relay_update ON public.%I FOR UPDATE TO relay_api USING (true) WITH CHECK (true)', t);
  END LOOP;
END
$access$;
GRANT UPDATE(name, currency, mode, status, scopes, verified_at, revision) ON stores TO relay_api;
GRANT UPDATE(envelope, key_version, expires_at, refresh_until, lease_until, revision) ON store_credentials TO relay_api;
GRANT UPDATE(sealed_code, consumed) ON store_oauth_attempts TO relay_api;
