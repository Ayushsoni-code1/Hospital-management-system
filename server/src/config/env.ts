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
      .default('true')
      .transform((val) => val === 'true'),
    MONGODB_URI: z.string().optional(),
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    CSRF_SECRET: z.string().min(32, 'CSRF_SECRET must be at least 32 characters'),
    SIGNED_URL_SECRET: z.string().min(32, 'SIGNED_URL_SECRET must be at least 32 characters'),
    COOKIE_SECURE: z
      .enum(['true', 'false'])
      .optional()
      .transform((val) => val === 'true'),
    IDLE_TIMEOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
    STORAGE_LOCAL_DIR: z.string().min(1).default('./uploads'),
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
  });

export type EnvConfig = Omit<z.infer<typeof envSchema>, 'CLIENT_ORIGIN'> & {
  CLIENT_ORIGINS: string[];
  IS_COOKIE_SECURE: boolean;
};

export function parseEnv(rawEnv: Record<string, string | undefined>): EnvConfig {
  const parsed = envSchema.parse(rawEnv);
  const origins = parsed.CLIENT_ORIGIN.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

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
    STORAGE_LOCAL_DIR: parsed.STORAGE_LOCAL_DIR,
    LOG_LEVEL: parsed.LOG_LEVEL,
    CLIENT_ORIGINS: origins,
    IS_COOKIE_SECURE: parsed.NODE_ENV === 'production' || parsed.COOKIE_SECURE,
  };
}

export const env: EnvConfig = parseEnv(process.env);
process.env.TZ = env.TZ;
