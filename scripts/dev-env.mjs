import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..');
export const DEFAULT_API_PORT = 4000;
export const DEFAULT_CLIENT_PORT = 5174;

export function parseEnvContent(content) {
  const result = {};
  const lines = content.replace(/\r\n?/g, '\n').split('\n');

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const match = rawLine.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) {
      continue;
    }

    const key = match[1];
    let val = match[2].trim();

    if (val.startsWith('"') || val.startsWith("'") || val.startsWith('`')) {
      const quote = val[0];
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
      if (endIdx !== -1) {
        val = val.slice(1, endIdx);
        if (quote === '"') {
          val = val.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\"/g, '"');
        }
      } else {
        val = val.slice(1).trim();
      }
    } else {
      const hashIdx = val.indexOf('#');
      if (hashIdx !== -1) {
        val = val.slice(0, hashIdx);
      }
      val = val.trim();
    }

    result[key] = val;
  }

  return result;
}

export function parseValidPort(raw) {
  if (raw === undefined || raw === null) {
    return null;
  }
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const num = Number(trimmed);
  if (Number.isInteger(num) && num >= 1 && num <= 65535) {
    return num;
  }
  return null;
}

export function resolveEnvFilePath(rootDir = ROOT_DIR) {
  const candidates = [path.join(rootDir, 'server', '.env'), path.join(rootDir, '.env')];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function resolveApiPort(rootDir = ROOT_DIR) {
  const fromEnv = parseValidPort(process.env.PORT);
  if (fromEnv !== null) {
    return fromEnv;
  }

  const envPath = resolveEnvFilePath(rootDir);
  if (envPath) {
    const parsed = parseEnvContent(fs.readFileSync(envPath, 'utf8'));
    const fromFile = parseValidPort(parsed.PORT);
    if (fromFile !== null) {
      return fromFile;
    }
  }

  return DEFAULT_API_PORT;
}

export function resolveClientPort() {
  const fromEnv = parseValidPort(process.env.CLIENT_PORT);
  if (fromEnv !== null) {
    return fromEnv;
  }
  return DEFAULT_CLIENT_PORT;
}
