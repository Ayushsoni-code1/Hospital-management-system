import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const compiledSeed = path.join(__dirname, 'dist', 'scripts', 'seed.js');

if (process.env.NODE_ENV === 'production' && fs.existsSync(compiledSeed)) {
  await import('./dist/scripts/seed.js');
} else {
  const result = spawnSync('npx', ['tsx', 'src/scripts/seed.ts'], {
    cwd: __dirname,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  process.exit(result.status ?? 0);
}
