import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT_DIR, resolveApiPort, resolveClientPort, resolveEnvFilePath } from './dev-env.mjs';

function validateServerEnv(rootDir = ROOT_DIR) {
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', "import './src/config/env.ts';"],
    {
      cwd: path.join(rootDir, 'server'),
      env: process.env,
      encoding: 'utf8',
      stdio: 'pipe',
    },
  );

  if (result.error) {
    console.error(`[dev] Failed to validate server environment: ${result.error.message}`);
    process.exit(1);
  }

  if (result.status !== 0) {
    console.error('[dev] Invalid server environment configuration.');
    if (!resolveEnvFilePath(rootDir)) {
      console.error(
        '[dev] Hint: No .env file found. Copy .env.example to .env before running "npm run dev".',
      );
    }
    const output = `${result.stderr || ''}${result.stdout || ''}`.trim();
    if (output) {
      console.error(output);
    }
    process.exit(1);
  }
}

function checkHostPort(host, port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (inUse) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(inUse);
    };
    socket.setTimeout(300);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function isPortInUse(port) {
  const [ipv4InUse, ipv6InUse] = await Promise.all([
    checkHostPort('127.0.0.1', port),
    checkHostPort('::1', port),
  ]);
  return ipv4InUse || ipv6InUse;
}

function checkPortBindable(port, host) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    probe.once('error', (err) => {
      finish({ ok: false, code: err && typeof err === 'object' ? err.code : undefined });
    });
    const listenOpts = host ? { port, host } : { port };
    probe.listen(listenOpts, () => {
      probe.close(() => finish({ ok: true }));
    });
  });
}

async function main() {
  validateServerEnv();

  const apiPort = resolveApiPort();
  const clientPort = resolveClientPort();

  if (apiPort === clientPort) {
    console.error(
      `[dev] API port and client port are both ${apiPort}. Set PORT in .env to a port other than ${clientPort}.`,
    );
    process.exit(1);
  }

  const [apiBusy, clientBusy] = await Promise.all([isPortInUse(apiPort), isPortInUse(clientPort)]);

  if (apiBusy) {
    console.error(
      `[dev] Port ${apiPort} is already in use. Stop the process listening on port ${apiPort} (or set a different PORT in .env) before running "npm run dev".`,
    );
    process.exit(1);
  }

  if (clientBusy) {
    console.error(
      `[dev] Port ${clientPort} is already in use. Stop the existing Vite/dev process listening on port ${clientPort} before running "npm run dev".`,
    );
    process.exit(1);
  }

  const [apiBind, clientBind] = await Promise.all([
    checkPortBindable(apiPort),
    checkPortBindable(clientPort, 'localhost'),
  ]);

  if (!apiBind.ok) {
    console.error(
      `[dev] Cannot bind API port ${apiPort} (${apiBind.code ?? 'error'}). Set a different PORT in .env or free port ${apiPort}.`,
    );
    process.exit(1);
  }

  if (!clientBind.ok) {
    console.error(
      `[dev] Cannot bind client port ${clientPort} (${clientBind.code ?? 'error'}). Free port ${clientPort} or set CLIENT_PORT.`,
    );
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
  main().catch((err) => {
    console.error(
      '[dev] Preflight check failed:',
      err instanceof Error ? err.message : String(err),
    );
    process.exit(1);
  });
}
