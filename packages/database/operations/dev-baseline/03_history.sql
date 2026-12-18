-- Run as the history table owner, relay_prisma, after Prisma initializes it.
ALTER TABLE public."_prisma_migrations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."_prisma_migrations" FROM PUBLIC, anon, authenticated, relay_api;
