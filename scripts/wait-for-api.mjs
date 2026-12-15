import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolveApiPort } from './dev-env.mjs';

const DEFAULT_POLL_INTERVAL_MS = 200;
const DEFAULT_TIMEOUT_MS = Number(process.env.WAIT_FOR_API_TIMEOUT_MS) || 120_000;
const MAX_HEALTH_BODY_BYTES = 4096;

export function probeHealthOnce(apiPort) {
  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname: 'localhost',
        port: apiPort,
        path: '/api/health',
        timeout: 1000,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve(false);
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
          if (body.length > MAX_HEALTH_BODY_BYTES) {
            req.destroy();
            resolve(false);
          }
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            resolve(Boolean(parsed && parsed.ok === true));
          } catch {
            resolve(false);
          }
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => {
      resolve(false);
    });
  });
}

export async function waitForApi({
  port = resolveApiPort(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  log = (msg) => console.log(msg),
  signal,
} = {}) {
  const healthUrl = `http://localhost:${port}/api/health`;
  const startedAt = Date.now();
  let loggedInitial = false;
  let lastNoticeAt = startedAt;

  while (!signal?.aborted) {
    const ok = await probeHealthOnce(port);
    if (ok) {
      return;
    }

    const elapsed = Date.now() - startedAt;
    if (elapsed >= timeoutMs) {
      throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for ${healthUrl}`);
    }

    if (!loggedInitial && elapsed >= 500) {
      log(`[client] Waiting for API server at ${healthUrl}...`);
      loggedInitial = true;
      lastNoticeAt = Date.now();
    } else if (loggedInitial && Date.now() - lastNoticeAt >= 10_000) {
      log(`[client] Still waiting for API server at ${healthUrl}...`);
      lastNoticeAt = Date.now();
    }

    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }
}

async function main() {
  const abortController = new AbortController();
  const stop = (signalName) => {
    abortController.abort();
    process.exit(signalName === 'SIGINT' ? 130 : 143);
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));

  try {
    await waitForApi({ signal: abortController.signal });
  } catch (err) {
    console.error(`[client] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main();
}
