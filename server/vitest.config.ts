import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      PORT: '4099',
      TZ: 'Asia/Kolkata',
      CLIENT_ORIGIN: 'http://localhost:5174',
      USE_MEMORY_DB: 'true',
      JWT_ACCESS_SECRET: 'test-access-secret-key-minimum-32-characters-long',
      JWT_REFRESH_SECRET: 'test-refresh-secret-key-minimum-32-characters-long',
      CSRF_SECRET: 'test-csrf-secret-key-minimum-32-characters-long',
      SIGNED_URL_SECRET: 'test-signed-url-secret-key-minimum-32-chars',
      COOKIE_SECURE: 'false',
      IDLE_TIMEOUT_MINUTES: '30',
      STORAGE_LOCAL_DIR: path.join(os.tmpdir(), 'clinic-test-uploads'),
      LOG_LEVEL: 'error',
    },
  },
});
