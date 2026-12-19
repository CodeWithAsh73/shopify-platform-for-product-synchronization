import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export function loadWorkspaceEnv(start = process.cwd()): void {
  let dir = start;
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
  const file = join(dir, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

const serverSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  FRONTEND_ORIGIN: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().url().optional(),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_JWT_AUDIENCE: z.string().default('authenticated'),
  LIVE_SHOPIFY_WRITES: z.enum(['false', 'true']).default('false'),
  SHOPIFY_OWNER_PUBLISH_ENABLED: z.enum(['false', 'true']).default('false'),
  SHOPIFY_TRANSPORT: z.enum(['mock', 'live']).default('mock'),
  SHOPIFY_CREDENTIAL_KEY: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  SHOPIFY_CLIENT_ID: z.string().min(1).optional(),
  SHOPIFY_CLIENT_SECRET: z.string().min(1).optional(),
  SHOPIFY_DEV_CLIENT_KEY: z.string().min(1).optional(),
  SHOPIFY_DEV_CLIENT_SECRECT: z.string().min(1).optional(),
  SHOPIFY_DEV_ORG_ID: z.string().uuid().optional(),
  SHOPIFY_CALLBACK_URL: z.string().url().optional(),
  SHOPIFY_OWNED_DOMAIN: z.string().optional(),
  SHOPIFY_OWNED_ORG: z.string().uuid().optional(),
  SHOPIFY_LEGACY_ORG: z.string().uuid().optional(),
  SHOPIFY_LEGACY_DOMAIN: z.string().optional(),
  SHOPIFY_REFRESH_SECRET: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  SHOPIFY_REFRESH_ORIGIN: z.string().url().optional(),
  SHOPIFY_API_VERSION: z.string().regex(/^20\d{2}-(01|04|07|10)$/).default('2026-10'),
  LOG_LEVEL: z.enum(['fatal','error','warn','info','debug','trace','silent']).default('info'),
});

export function readServerConfig(env: NodeJS.ProcessEnv = process.env) {
  const config = serverSchema.parse(env);
  if (config.LIVE_SHOPIFY_WRITES === 'true' && config.SHOPIFY_TRANSPORT !== 'live') {
    throw new Error('Live writes require an explicitly configured live transport');
  }
  return config;
}
export type ServerConfig = ReturnType<typeof readServerConfig>;

