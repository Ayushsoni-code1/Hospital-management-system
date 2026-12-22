import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const candidateEnvPaths = [
  path.resolve(process.cwd(), '.env'),
  path.resolve(__dirname, '../../../.env'),
  path.resolve(__dirname, '../../.env'),
];

for (const envPath of candidateEnvPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
    break;
  }
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    TZ: z.string().min(1).default('Asia/Kolkata'),
    CLIENT_ORIGIN: z.string().min(1).default('http://localhost:5174'),
    USE_MEMORY_DB: z
      .enum(['true', 'false'])
      .optional()
      .transform((val) => {
        if (val !== undefined) return val === 'true';
        return true;
      }),
    MONGODB_URI: z.string().optional(),
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    CSRF_SECRET: z.string().min(32, 'CSRF_SECRET must be at least 32 characters'),
    SIGNED_URL_SECRET: z.string().min(32, 'SIGNED_URL_SECRET must be at least 32 characters'),
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .optional()
      .transform((val) => (val === undefined ? undefined : val === 'true')),
    IDLE_TIMEOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
    STORAGE_PROVIDER: z.enum(['local', 's3', 'vercel_blob']).default('local'),
    STORAGE_LOCAL_DIR: z.string().min(1).default('./uploads'),
    BLOB_READ_WRITE_TOKEN: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v === '' ? undefined : v)),
    VERCEL: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v === '' ? undefined : v)),
    S3_ENDPOINT: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v === '' ? undefined : v)),
    S3_REGION: z.string().trim().min(1).default('ap-south-1'),
    S3_BUCKET: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v === '' ? undefined : v)),
    S3_ACCESS_KEY_ID: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v === '' ? undefined : v)),
    S3_SECRET_ACCESS_KEY: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v === '' ? undefined : v)),
    S3_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((val) => val === 'true'),
    SERVE_CLIENT: z
      .enum(['true', 'false'])
      .optional()
      .transform((val) => (val === undefined ? undefined : val === 'true')),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  .superRefine((data, ctx) => {
    const origins = data.CLIENT_ORIGIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (origins.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLIENT_ORIGIN'],
        message: 'CLIENT_ORIGIN must contain at least one valid origin URL',
      });
    }
    for (const origin of origins) {
      try {
        new URL(origin);
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: ['CLIENT_ORIGIN'],
          message: `Invalid origin URL in CLIENT_ORIGIN: ${origin}`,
        });
      }
    }
    if (data.NODE_ENV === 'production' && data.USE_MEMORY_DB) {
      ctx.addIssue({
        code: 'custom',
        path: ['USE_MEMORY_DB'],
        message: 'USE_MEMORY_DB cannot be true in production',
      });
    }
    if ((data.NODE_ENV === 'production' || !data.USE_MEMORY_DB) && !data.MONGODB_URI?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['MONGODB_URI'],
        message: 'MONGODB_URI is required when USE_MEMORY_DB is false or in production',
      });
    }
    if (data.S3_ENDPOINT) {
      try {
        new URL(data.S3_ENDPOINT);
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: ['S3_ENDPOINT'],
          message: `Invalid S3_ENDPOINT URL: ${data.S3_ENDPOINT}`,
        });
      }
    }
    if (data.STORAGE_PROVIDER === 's3') {
      if (!data.S3_BUCKET) {
        ctx.addIssue({
          code: 'custom',
          path: ['S3_BUCKET'],
          message: 'S3_BUCKET is required when STORAGE_PROVIDER=s3',
        });
      }
      if (!data.S3_ACCESS_KEY_ID) {
        ctx.addIssue({
          code: 'custom',
          path: ['S3_ACCESS_KEY_ID'],
          message: 'S3_ACCESS_KEY_ID is required when STORAGE_PROVIDER=s3',
        });
      }
      if (!data.S3_SECRET_ACCESS_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['S3_SECRET_ACCESS_KEY'],
          message: 'S3_SECRET_ACCESS_KEY is required when STORAGE_PROVIDER=s3',
        });
      }
    }
    if (data.STORAGE_PROVIDER === 'vercel_blob' && !data.BLOB_READ_WRITE_TOKEN) {
      ctx.addIssue({
        code: 'custom',
        path: ['BLOB_READ_WRITE_TOKEN'],
        message: 'BLOB_READ_WRITE_TOKEN is required when STORAGE_PROVIDER=vercel_blob',
      });
    }
    if (data.NODE_ENV === 'production' && data.VERCEL && data.STORAGE_PROVIDER === 'local') {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_PROVIDER'],
        message:
          'STORAGE_PROVIDER cannot be local on Vercel production deployments; configure vercel_blob or s3',
      });
    }
  });

export type EnvConfig = Omit<
  z.infer<typeof envSchema>,
  'CLIENT_ORIGIN' | 'BLOB_READ_WRITE_TOKEN' | 'VERCEL'
> & {
  CLIENT_ORIGINS: string[];
  IS_COOKIE_SECURE: boolean;
};

export function parseEnv(rawEnv: Record<string, string | undefined>): EnvConfig {
  const normalizedRawEnv: Record<string, string | undefined> = { ...rawEnv };
  if (
    normalizedRawEnv.USE_MEMORY_DB === undefined &&
    normalizedRawEnv.NODE_ENV === 'production' &&
    normalizedRawEnv.MONGODB_URI?.trim()
  ) {
    normalizedRawEnv.USE_MEMORY_DB = 'false';
  }
  if (
    normalizedRawEnv.STORAGE_PROVIDER === undefined &&
    normalizedRawEnv.BLOB_READ_WRITE_TOKEN?.trim()
  ) {
    normalizedRawEnv.STORAGE_PROVIDER = 'vercel_blob';
  }

  const parsed = envSchema.parse(normalizedRawEnv);
  const originSet = new Set(
    parsed.CLIENT_ORIGIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  if (normalizedRawEnv.VERCEL) {
    for (const host of [
      normalizedRawEnv.VERCEL_URL,
      normalizedRawEnv.VERCEL_BRANCH_URL,
      normalizedRawEnv.VERCEL_PROJECT_PRODUCTION_URL,
    ]) {
      if (host?.trim()) {
        const cleanHost = host
          .trim()
          .replace(/^https?:\/\//, '')
          .replace(/\/+$/, '');
        originSet.add(`https://${cleanHost}`);
      }
    }
  }
  const origins = Array.from(originSet);

  return {
    NODE_ENV: parsed.NODE_ENV,
    PORT: parsed.PORT,
    TZ: parsed.TZ,
    USE_MEMORY_DB: parsed.USE_MEMORY_DB,
    MONGODB_URI: parsed.MONGODB_URI,
    JWT_ACCESS_SECRET: parsed.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: parsed.JWT_REFRESH_SECRET,
    CSRF_SECRET: parsed.CSRF_SECRET,
    SIGNED_URL_SECRET: parsed.SIGNED_URL_SECRET,
    COOKIE_SECURE: parsed.COOKIE_SECURE,
    IDLE_TIMEOUT_MINUTES: parsed.IDLE_TIMEOUT_MINUTES,
    STORAGE_PROVIDER: parsed.STORAGE_PROVIDER,
    STORAGE_LOCAL_DIR: parsed.STORAGE_LOCAL_DIR,
    S3_ENDPOINT: parsed.S3_ENDPOINT,
    S3_REGION: parsed.S3_REGION,
    S3_BUCKET: parsed.S3_BUCKET,
    S3_ACCESS_KEY_ID: parsed.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: parsed.S3_SECRET_ACCESS_KEY,
    S3_FORCE_PATH_STYLE: parsed.S3_FORCE_PATH_STYLE,
    SERVE_CLIENT: parsed.SERVE_CLIENT,
    LOG_LEVEL: parsed.LOG_LEVEL,
    CLIENT_ORIGINS: origins,
    IS_COOKIE_SECURE: parsed.COOKIE_SECURE ?? parsed.NODE_ENV === 'production',
  };
}

export const env: EnvConfig = parseEnv(process.env);
process.env.TZ = env.TZ;
