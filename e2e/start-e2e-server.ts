import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const E2E_PORT = process.env.PORT ?? '4010';
const E2E_UPLOADS = path.resolve(process.cwd(), 'e2e', '.tmp-uploads');

process.env.NODE_ENV = 'development';
process.env.PORT = E2E_PORT;
process.env.TZ = 'Asia/Kolkata';
process.env.CLIENT_ORIGIN = `http://localhost:${E2E_PORT}`;
process.env.SERVE_CLIENT = 'true';
process.env.USE_MEMORY_DB = 'true';
process.env.COOKIE_SECURE = 'false';
process.env.STORAGE_PROVIDER = 'local';
process.env.STORAGE_LOCAL_DIR = E2E_UPLOADS;
process.env.PDF_ENGINE = process.env.PDF_ENGINE ?? 'pdfkit';
process.env.JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET ?? 'e2e-access-secret-key-minimum-32-chars';
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET ?? 'e2e-refresh-secret-key-minimum-32-chars';
process.env.CSRF_SECRET = process.env.CSRF_SECRET ?? 'e2e-csrf-secret-key-minimum-32-chars';
process.env.SIGNED_URL_SECRET =
  process.env.SIGNED_URL_SECRET ?? 'e2e-signed-url-secret-minimum-32-chars';

async function main() {
  await fs.rm(E2E_UPLOADS, { recursive: true, force: true });

  const [
    { createApp },
    { connectDatabase, disconnectDatabase },
    { initSocketServer },
    { setSocketServer },
    { seedDemoClinicData },
  ] = await Promise.all([
    import('../server/src/app.js'),
    import('../server/src/config/db.js'),
    import('../server/src/realtime/socket.js'),
    import('../server/src/realtime/socketBus.js'),
    import('../server/src/services/seed.service.js'),
  ]);

  await connectDatabase();
  await seedDemoClinicData({
    fixedPasswords: {
      admin: process.env.E2E_ADMIN_PASSWORD ?? 'E2eAdmin!2026',
      doctor: process.env.E2E_DOCTOR_PASSWORD ?? 'E2eDoctor!2026',
      receptionist: process.env.E2E_RECEPTION_PASSWORD ?? 'E2eRecep!2026',
    },
    resetExistingPasswords: true,
  });

  const app = createApp();
  const server = http.createServer(app);
  const io = initSocketServer(server);

  await new Promise<void>((resolve) => {
    server.listen(Number(E2E_PORT), () => {
      console.log(`[e2e-server] Listening on http://localhost:${E2E_PORT}`);
      resolve();
    });
  });

  const shutdown = async () => {
    setSocketServer(null);
    void io.close();
    server.close(async () => {
      await disconnectDatabase();
      await fs.rm(E2E_UPLOADS, { recursive: true, force: true });
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[e2e-server] Fatal startup error:', err);
  process.exit(1);
});
