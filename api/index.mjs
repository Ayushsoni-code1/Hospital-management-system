let cachedApp = null;
let initPromise = null;
let lastRolloverDateKey = null;
let rolloverPromise = null;
let getISTDateKeyFn = null;
let runMidnightRolloverFn = null;

async function ensureServerlessRollover() {
  if (!getISTDateKeyFn || !runMidnightRolloverFn) return;
  const todayKey = getISTDateKeyFn();
  if (lastRolloverDateKey === todayKey) return;

  if (!rolloverPromise) {
    rolloverPromise = runMidnightRolloverFn()
      .then(() => {
        lastRolloverDateKey = todayKey;
      })
      .catch((err) => {
        console.error(
          'Serverless rollover catch-up error:',
          err instanceof Error ? err.message : 'Unknown error',
        );
      })
      .finally(() => {
        rolloverPromise = null;
      });
  }

  await rolloverPromise;
}

async function getReadyApp() {
  if (!initPromise) {
    initPromise = (async () => {
      const [
        { createApp },
        { connectDatabase },
        { ensureClinicFoundations },
        { runMidnightRollover },
        { getISTDateKey },
      ] = await Promise.all([
        import('../server/dist/app.js'),
        import('../server/dist/config/db.js'),
        import('../server/dist/services/seed.service.js'),
        import('../server/dist/services/visit.service.js'),
        import('../server/dist/utils/time.js'),
      ]);
      getISTDateKeyFn = getISTDateKey;
      runMidnightRolloverFn = runMidnightRollover;
      await connectDatabase();
      await ensureClinicFoundations();
      cachedApp = createApp();
      return cachedApp;
    })().catch((err) => {
      initPromise = null;
      cachedApp = null;
      throw err;
    });
  }
  const app = cachedApp ?? (await initPromise);
  await ensureServerlessRollover();
  return app;
}

export default async function handler(req, res) {
  try {
    const app = await getReadyApp();
    return app(req, res);
  } catch (err) {
    console.error(
      'Vercel API bootstrap error:',
      err instanceof Error ? err.message : 'Unknown error',
    );
    res.status(503).json({
      error: 'SERVER_CONFIG_INCOMPLETE',
      message: 'Clinic API server is not configured or cannot connect to MongoDB.',
    });
  }
}
