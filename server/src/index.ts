import http from 'node:http';
import net from 'node:net';
import type { Server as SocketIOServer } from 'socket.io';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { env } from './config/env.js';
import { User } from './models/User.js';
import { initSocketServer } from './realtime/socket.js';
import { setSocketServer } from './realtime/socketBus.js';
import { ensureDefaultClinicSettings, seedDemoClinicData } from './services/seed.service.js';
import { destroyStorageClients } from './services/storage.service.js';
import { startMidnightRolloverScheduler } from './services/visit.service.js';
import { logger } from './utils/logger.js';

function checkIpv4LoopbackBusy(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let settled = false;
    const finish = (busy: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(busy);
    };
    socket.setTimeout(300);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function bootstrap() {
  let shuttingDown = false;
  let shutdownPromise: Promise<void> | null = null;
  let server: http.Server | null = null;
  let io: SocketIOServer | null = null;
  let stopRolloverScheduler: (() => void) | null = null;

  const performShutdown = async () => {
    logger.info('Shutting down server');

    const forceExitTimer = setTimeout(() => {
      process.exit(0);
    }, 8000);
    forceExitTimer.unref();

    stopRolloverScheduler?.();
    setSocketServer(null);

    if (server?.listening) {
      const httpServer = server;
      const closeAllTimer = setTimeout(() => {
        if (typeof httpServer.closeAllConnections === 'function') {
          httpServer.closeAllConnections();
        }
      }, 2000);
      closeAllTimer.unref();

      await new Promise<void>((resolve) => {
        httpServer.close(() => {
          clearTimeout(closeAllTimer);
          resolve();
        });
        void io?.close();
        if (typeof httpServer.closeIdleConnections === 'function') {
          httpServer.closeIdleConnections();
        }
      });
    } else if (io) {
      void io.close();
    }

    await disconnectDatabase().catch((err) => {
      logger.error('Error disconnecting database during shutdown', {
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    });
    destroyStorageClients();
    clearTimeout(forceExitTimer);
    process.exit(0);
  };

  const shutdown = () => {
    if (shuttingDown) {
      return shutdownPromise ?? Promise.resolve();
    }
    shuttingDown = true;
    shutdownPromise = performShutdown();
    return shutdownPromise;
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  try {
    await connectDatabase();
    if (shuttingDown) {
      await disconnectDatabase().catch(() => undefined);
      await shutdownPromise;
      return;
    }

    if (env.USE_MEMORY_DB && env.NODE_ENV === 'development') {
      const existingCount = await User.countDocuments({});
      if (shuttingDown) {
        await shutdownPromise;
        return;
      }
      if (existingCount === 0) {
        const seedResult = await seedDemoClinicData();
        if (shuttingDown) {
          await shutdownPromise;
          return;
        }
        console.log(
          `[dev-seed] Seeded ${seedResult.patientsCreated} demo patients, ${seedResult.visitsCreated} visits, ` +
            `${seedResult.invoicesCreated} invoices, ${seedResult.showcaseCasesCreated} showcase cases.`,
        );
        console.log('[dev-seed] Seeded demo users for local MongoMemoryReplSet (shown once):');
        for (const user of seedResult.users) {
          if (user.password) {
            console.log(
              `  - ${user.email} [${user.roles.join(', ')}] => password: ${user.password}`,
            );
          }
        }
      }
    } else {
      await ensureDefaultClinicSettings();
      if (shuttingDown) {
        await shutdownPromise;
        return;
      }
    }

    if (process.platform === 'win32' && env.NODE_ENV === 'development') {
      if (await checkIpv4LoopbackBusy(env.PORT)) {
        const err = new Error(
          `listen EADDRINUSE: 127.0.0.1:${env.PORT} is already in use`,
        ) as Error & {
          code?: string;
        };
        err.code = 'EADDRINUSE';
        await disconnectDatabase().catch(() => undefined);
        destroyStorageClients();
        throw err;
      }
    }

    const app = createApp();
    server = http.createServer(app);
    io = initSocketServer(server);

    try {
      await new Promise<void>((resolve, reject) => {
        const httpServer = server!;
        const onError = (err: Error) => {
          httpServer.off('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          httpServer.off('error', onError);
          resolve();
        };
        httpServer.once('error', onError);
        httpServer.once('listening', onListening);
        if (shuttingDown) {
          httpServer.off('error', onError);
          httpServer.off('listening', onListening);
          resolve();
          return;
        }
        httpServer.listen(env.PORT);
      });
    } catch (err) {
      setSocketServer(null);
      void io.close();
      await disconnectDatabase().catch(() => undefined);
      destroyStorageClients();
      throw err;
    }

    if (shuttingDown) {
      await shutdownPromise;
      return;
    }

    stopRolloverScheduler = startMidnightRolloverScheduler();

    logger.info('Clinic API server listening', {
      port: env.PORT,
      env: env.NODE_ENV,
      tz: env.TZ,
    });
  } catch (err) {
    if (shuttingDown) {
      await shutdownPromise;
      return;
    }
    throw err;
  }
}

bootstrap().catch((err) => {
  logger.error('Fatal server startup failure', {
    errorMessage: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
