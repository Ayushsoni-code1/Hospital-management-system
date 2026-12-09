import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { ensureDefaultClinicSettings } from '../services/seed.service.js';
import { NotFoundError, NotImplementedError, UnauthorizedError } from '../utils/errors.js';

function planned(phase: number) {
  return () => {
    throw new NotImplementedError(`Endpoint scheduled for Phase ${phase}`);
  };
}

export const showcaseRouter = Router();
showcaseRouter.get('/public', async (_req, _res) => {
  const { settings } = await ensureDefaultClinicSettings();
  if (!settings.showcasePublic) {
    throw new NotFoundError('Public showcase is currently disabled');
  }
  throw new NotImplementedError('Endpoint scheduled for Phase 8');
});
showcaseRouter.get('/kiosk', (_req, _res) => {
  throw new UnauthorizedError('Valid kiosk token is required', 'INVALID_KIOSK_TOKEN');
});
showcaseRouter.use(requireAuth, requireRoles('doctor', 'admin'));
showcaseRouter.get('/drafts', planned(8));
showcaseRouter.get('/', planned(8));
showcaseRouter.post('/', planned(8));
showcaseRouter.patch('/:id', planned(8));
showcaseRouter.post('/:id/approve', requireRoles('admin'), planned(8));
showcaseRouter.post('/:id/withdraw-consent', requireRoles('admin'), planned(8));

export const reportsRouter = Router();
reportsRouter.use(requireAuth, requireRoles('admin'));
reportsRouter.get('/daily-collection', planned(8));
reportsRouter.get('/dues', planned(8));
reportsRouter.get('/patient-counts', planned(8));
