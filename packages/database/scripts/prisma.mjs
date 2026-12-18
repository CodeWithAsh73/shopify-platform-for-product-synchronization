import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const envFile = resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const command = process.argv[2];
if (command === 'generate' || command === 'validate') {
  process.env.DATABASE_URL ||= 'postgresql://placeholder:placeholder@localhost:5432/relay';
  process.env.DIRECT_URL ||= process.env.DATABASE_URL;
} else if (!process.env.DATABASE_URL || !process.env.DIRECT_URL) {
  console.error('Configure DATABASE_URL and DIRECT_URL privately before running database commands.');
  process.exit(1);
}
const cli = resolve(import.meta.dirname, '../node_modules/prisma/build/index.js');
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
process.exit(result.status ?? 1);

