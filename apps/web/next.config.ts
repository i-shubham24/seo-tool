import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const enableStandalone =
  process.platform !== 'win32' || process.env.NEXT_OUTPUT_STANDALONE === 'true';

const nextConfig: NextConfig = {
  ...(enableStandalone ? { output: 'standalone' as const } : {}),
  outputFileTracingRoot: path.join(__dirname, '../../'),
  transpilePackages: ['@seo/db', '@seo/providers'],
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
