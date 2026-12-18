import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
const envFile = resolve(process.cwd(), '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
/** @type {import('next').NextConfig} */
const config = {};
export default config;

