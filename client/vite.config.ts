import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function parseValidPort(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isInteger(num) && num >= 1 && num <= 65535 ? num : null;
}

function parseDotEnvPort(content: string): number | null {
  let portRaw: string | undefined;
  for (const rawLine of content.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = rawLine.match(/^\s*(?:export\s+)?PORT\s*=\s*(.*)$/);
    if (!match) continue;
    let val = (match[1] ?? '').trim();
    if (val.startsWith('"') || val.startsWith("'") || val.startsWith('`')) {
      const quote = val[0]!;
      let endIdx = -1;
      for (let i = 1; i < val.length; i += 1) {
        if (val[i] === '\\' && quote === '"') {
          i += 1;
          continue;
        }
        if (val[i] === quote) {
          endIdx = i;
          break;
        }
      }
      val = endIdx !== -1 ? val.slice(1, endIdx) : val.slice(1).trim();
    } else {
      const hashIdx = val.indexOf('#');
      if (hashIdx !== -1) val = val.slice(0, hashIdx);
      val = val.trim();
    }
    portRaw = val;
  }
  return parseValidPort(portRaw);
}

function resolveApiPort(): number {
  const fromEnv = parseValidPort(process.env.PORT);
  if (fromEnv !== null) return fromEnv;

  for (const candidate of [path.join(ROOT_DIR, 'server', '.env'), path.join(ROOT_DIR, '.env')]) {
    if (fs.existsSync(candidate)) {
      const parsed = parseDotEnvPort(fs.readFileSync(candidate, 'utf8'));
      if (parsed !== null) return parsed;
      break;
    }
  }
  return 4000;
}

function resolveClientPort(): number {
  return parseValidPort(process.env.CLIENT_PORT) ?? 5174;
}

const apiPort = resolveApiPort();
const clientPort = resolveClientPort();
const apiOrigin = `http://localhost:${apiPort}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (
              id.includes('react-router-dom') ||
              id.includes('/react-dom/') ||
              id.includes('/react/')
            ) {
              return 'react-vendor';
            }
            if (id.includes('@tanstack/react-query')) {
              return 'query-vendor';
            }
            if (id.includes('i18next')) {
              return 'i18n-vendor';
            }
            if (id.includes('lucide-react')) {
              return 'icons-vendor';
            }
            if (id.includes('socket.io-client') || id.includes('engine.io-client')) {
              return 'socket-vendor';
            }
            if (
              id.includes('react-hook-form') ||
              id.includes('@hookform/resolvers') ||
              id.includes('/zod/')
            ) {
              return 'forms-vendor';
            }
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: clientPort,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiOrigin,
        changeOrigin: true,
      },
      '/socket.io': {
        target: apiOrigin,
        ws: true,
      },
    },
  },
});
