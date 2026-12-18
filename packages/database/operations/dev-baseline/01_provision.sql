-- One-time Dev operation, recorded separately from application migrations.
-- The role only needs CREATE until Prisma creates its own history table.
DO $guard$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL
    OR EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'catalog_relay_prisma_login')
    OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'relay_api')
  THEN
    RAISE EXCEPTION 'Unexpected Dev baseline state';
  END IF;
END
$guard$;

CREATE ROLE relay_prisma NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4;
GRANT USAGE, CREATE ON SCHEMA public TO relay_prisma;

DO $bootstrap$
DECLARE
  credential text := encode(extensions.gen_random_bytes(32), 'hex');
BEGIN
  PERFORM vault.create_secret(credential, 'catalog_relay_prisma_login',
    'Catalog Relay Dev Prisma history connection');
  EXECUTE format('ALTER ROLE relay_prisma LOGIN PASSWORD %L', credential);
END
$bootstrap$;
