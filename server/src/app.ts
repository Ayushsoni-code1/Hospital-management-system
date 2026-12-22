import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { csrfProtection } from './middleware/csrf.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createLoginRateLimiter } from './middleware/rateLimit.js';
import { sanitizeNoSql } from './middleware/sanitize.js';
import { appointmentsRouter } from './routes/appointments.routes.js';
import { auditRouter } from './routes/audit.routes.js';
import { attachmentsRouter } from './routes/attachments.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { clinicalNotesRouter } from './routes/clinicalNotes.routes.js';
import { filesRouter } from './routes/files.routes.js';
import { installmentsRouter } from './routes/installments.routes.js';
import { invoicesRouter } from './routes/invoices.routes.js';
import { patientsRouter } from './routes/patients.routes.js';
import { paymentsRouter } from './routes/payments.routes.js';
import { pharmacyRouter } from './routes/pharmacy.routes.js';
import { reportsRouter } from './routes/reports.routes.js';
import { servicesRouter } from './routes/services.routes.js';
import { settingsRouter } from './routes/settings.routes.js';
import { showcaseRouter } from './routes/showcase.routes.js';
import { treatmentPlansRouter } from './routes/treatmentPlans.routes.js';
import { usersRouter } from './routes/users.routes.js';
import { visitsRouter } from './routes/visits.routes.js';
import { ForbiddenError } from './utils/errors.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveClientDistDir(): string | null {
  const candidates = [
    path.resolve(__dirname, '../../../client/dist'),
    path.resolve(__dirname, '../../client/dist'),
    path.resolve(process.cwd(), 'client/dist'),
    path.resolve(process.cwd(), '../client/dist'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) {
      return candidate;
    }
  }
  return null;
}

export function createApp() {
  const app = express();

  if (env.NODE_ENV === 'production' || Boolean(process.env.VERCEL)) {
    app.set('trust proxy', 1);
  }
  app.disable('x-powered-by');
  app.set('query parser', 'extended');
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'same-site' },
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          'img-src': ["'self'", 'data:', 'blob:'],
          'connect-src': ["'self'", 'ws:', 'wss:', ...env.CLIENT_ORIGINS],
          // Avoid forcing https:// subresource upgrades when running plain HTTP (e.g. local Docker demo)
          'upgrade-insecure-requests': env.IS_COOKIE_SECURE ? [] : null,
        },
      },
    }),
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (env.CLIENT_ORIGINS.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new ForbiddenError(`Origin not allowed by CORS: ${origin}`, 'CORS_REJECTED'));
      },
      credentials: true,
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(sanitizeNoSql);
  app.use(csrfProtection);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      env: env.NODE_ENV,
      tz: env.TZ,
      storage: env.STORAGE_PROVIDER,
    });
  });

  app.use('/api/auth', createAuthRouter(createLoginRateLimiter()));
  app.use('/api/settings', settingsRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/audit-logs', auditRouter);
  app.use('/api/files', filesRouter);

  app.use('/api/patients', patientsRouter);
  app.use('/api/visits', visitsRouter);
  app.use('/api/appointments', appointmentsRouter);
  app.use('/api/clinical-notes', clinicalNotesRouter);
  app.use('/api/attachments', attachmentsRouter);
  app.use('/api/treatment-plans', treatmentPlansRouter);
  app.use('/api/services', servicesRouter);
  app.use('/api/pharmacy', pharmacyRouter);
  app.use('/api/invoices', invoicesRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/installments', installmentsRouter);
  app.use('/api/showcase', showcaseRouter);
  app.use('/api/reports', reportsRouter);

  const shouldServeClient =
    env.SERVE_CLIENT === true || (env.NODE_ENV === 'production' && env.SERVE_CLIENT !== false);
  const clientDistDir = shouldServeClient ? resolveClientDistDir() : null;

  if (clientDistDir) {
    app.use(
      '/assets',
      express.static(path.join(clientDistDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      }),
    );
    app.use(express.static(clientDistDir, { index: false }));

    app.get('/{*splat}', (req, res, next) => {
      if (
        req.path.startsWith('/api/') ||
        req.path === '/api' ||
        req.path.startsWith('/socket.io') ||
        req.path.startsWith('/assets/')
      ) {
        next();
        return;
      }
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
