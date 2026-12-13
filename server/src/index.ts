import http from 'node:http';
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

async function bootstrap() {
  await connectDatabase();

  if (env.USE_MEMORY_DB && env.NODE_ENV === 'development') {
    const existingCount = await User.countDocuments({});
    if (existingCount === 0) {
      const seedResult = await seedDemoClinicData();
      console.log(
        `[dev-seed] Seeded ${seedResult.patientsCreated} demo patients, ${seedResult.visitsCreated} visits, ` +
          `${seedResult.invoicesCreated} invoices, ${seedResult.showcaseCasesCreated} showcase cases.`,
      );
      console.log('[dev-seed] Seeded demo users for local MongoMemoryReplSet (shown once):');
      for (const user of seedResult.users) {
        if (user.password) {
          console.log(`  - ${user.email} [${user.roles.join(', ')}] => password: ${user.password}`);
        }
      }
    }
  } else {
    await ensureDefaultClinicSettings();
  }

  const app = createApp();
  const server = http.createServer(app);
  const io = initSocketServer(server);
  const stopRolloverScheduler = startMidnightRolloverScheduler();

  server.listen(env.PORT, () => {
    logger.info('Clinic API server listening', {
      port: env.PORT,
      env: env.NODE_ENV,
      tz: env.TZ,
    });
  });

  const shutdown = async () => {
    logger.info('Shutting down server');
    stopRolloverScheduler();
    setSocketServer(null);
    void io.close();
    server.close(async () => {
      await disconnectDatabase();
      destroyStorageClients();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  logger.error('Fatal server startup failure', {
    errorMessage: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
