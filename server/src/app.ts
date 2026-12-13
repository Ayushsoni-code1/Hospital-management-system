import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { csrfProtection } from './middleware/csrf.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createLoginRateLimiter } from './middleware/rateLimit.js';
import { sanitizeNoSql } from './middleware/sanitize.js';
import { auditRouter } from './routes/audit.routes.js';
import { attachmentsRouter } from './routes/attachments.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { clinicalNotesRouter } from './routes/clinicalNotes.routes.js';
import { filesRouter } from './routes/files.routes.js';
import { installmentsRouter } from './routes/installments.routes.js';
import { invoicesRouter } from './routes/invoices.routes.js';
import { patientsRouter } from './routes/patients.routes.js';
import { paymentsRouter } from './routes/payments.routes.js';
import { reportsRouter } from './routes/reports.routes.js';
import { servicesRouter } from './routes/services.routes.js';
import { settingsRouter } from './routes/settings.routes.js';
import { showcaseRouter } from './routes/showcase.routes.js';
import { treatmentPlansRouter } from './routes/treatmentPlans.routes.js';
import { usersRouter } from './routes/users.routes.js';
import { visitsRouter } from './routes/visits.routes.js';
import { ForbiddenError } from './utils/errors.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('query parser', 'extended');
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'same-site' },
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
    });
  });

  app.use('/api/auth', createAuthRouter(createLoginRateLimiter()));
  app.use('/api/settings', settingsRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/audit-logs', auditRouter);
  app.use('/api/files', filesRouter);

  app.use('/api/patients', patientsRouter);
  app.use('/api/visits', visitsRouter);
  app.use('/api/clinical-notes', clinicalNotesRouter);
  app.use('/api/attachments', attachmentsRouter);
  app.use('/api/treatment-plans', treatmentPlansRouter);
  app.use('/api/services', servicesRouter);
  app.use('/api/invoices', invoicesRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/installments', installmentsRouter);
  app.use('/api/showcase', showcaseRouter);
  app.use('/api/reports', reportsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
