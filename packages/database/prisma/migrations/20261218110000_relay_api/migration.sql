-- Dedicated Express identity. Tenant membership is enforced by the API.
-- Fail instead of adopting a pre-existing identity with unknown privileges.
CREATE ROLE relay_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 12;
GRANT USAGE ON SCHEMA public TO relay_api;
GRANT SELECT, INSERT ON public.organizations, public.organization_members,
  public.audit_logs, public.products, public.product_variants,
  public.product_versions, public.outbox_events TO relay_api;
GRANT UPDATE (title, description, revision, archived_at, updated_at)
  ON public.products TO relay_api;

DO $policies$
DECLARE
  relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'organizations', 'organization_members', 'audit_logs', 'products',
    'product_variants', 'product_versions', 'outbox_events'
  ] LOOP
    EXECUTE format('CREATE POLICY relay_api_read ON public.%I FOR SELECT TO relay_api USING (true)', relation_name);
    EXECUTE format('CREATE POLICY relay_api_insert ON public.%I FOR INSERT TO relay_api WITH CHECK (true)', relation_name);
  END LOOP;
END
$policies$;

CREATE POLICY relay_api_update ON public.products FOR UPDATE TO relay_api
  USING (true) WITH CHECK (true);

-- On Supabase, issue the credential inside Postgres and protect it in Vault.
-- Plain PostgreSQL test installations leave the role unable to log in.
DO $bootstrap$
DECLARE
  credential text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'supabase_vault') THEN
    credential := encode(extensions.gen_random_bytes(32), 'hex');
    PERFORM vault.create_secret(credential, 'catalog_relay_api_login', 'Restricted Express database login');
    EXECUTE format('ALTER ROLE relay_api LOGIN PASSWORD %L', credential);
  END IF;
END
$bootstrap$;
