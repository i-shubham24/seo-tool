import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The monorepo keeps a single .env at the repo root. Next.js only reads env files
// from apps/web, so load the root file here (existing env vars always win).
const rootEnvPath = path.join(__dirname, '../../.env');
if (fs.existsSync(rootEnvPath)) {
  try {
    process.loadEnvFile(rootEnvPath);
  } catch {
    // Malformed .env should not crash the build; missing vars surface at runtime.
  }
}

const enableStandalone =
  process.platform !== 'win32' || process.env.NEXT_OUTPUT_STANDALONE === 'true';

const nextConfig: NextConfig = {
  ...(enableStandalone ? { output: 'standalone' as const } : {}),
  outputFileTracingRoot: path.join(__dirname, '../../'),
  transpilePackages: ['@seo/db', '@seo/providers'],
  // Lets the UI show whether paid SEO data is sandbox (fake) or live; never a secret.
  env: { NEXT_PUBLIC_DATA_MODE: process.env.DATAFORSEO_ENV === 'live' ? 'live' : 'sandbox' },
  serverExternalPackages: ['bullmq', 'ioredis', '@seo/ai'],
  webpack: (config) => {
    config.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js'],
      '.mjs': ['.mts', '.mjs'],
    };
    return config;
  },
};

export default nextConfig;
