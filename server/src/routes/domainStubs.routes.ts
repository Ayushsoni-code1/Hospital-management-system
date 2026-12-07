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

export const patientsRouter = Router();
patientsRouter.use(requireAuth);
patientsRouter.get('/', requireRoles('receptionist', 'doctor', 'admin'), planned(3));
patientsRouter.post('/', requireRoles('receptionist', 'doctor', 'admin'), planned(3));
patientsRouter.get('/:id', requireRoles('receptionist', 'doctor', 'admin'), planned(3));
patientsRouter.patch('/:id', requireRoles('receptionist', 'doctor', 'admin'), planned(3));
patientsRouter.patch(
  '/:id/other-treatments',
  requireRoles('receptionist', 'doctor', 'admin'),
  planned(3),
);
patientsRouter.delete('/:id', requireRoles('admin'), planned(3));

export const visitsRouter = Router();
visitsRouter.use(requireAuth);
visitsRouter.get('/', requireRoles('receptionist', 'doctor', 'admin'), planned(4));
visitsRouter.post('/', requireRoles('receptionist', 'doctor', 'admin'), planned(4));
visitsRouter.patch('/:id/status', requireRoles('receptionist', 'doctor', 'admin'), planned(4));

export const clinicalNotesRouter = Router();
clinicalNotesRouter.use(requireAuth, requireRoles('doctor', 'admin'));
clinicalNotesRouter.get('/visit/:visitId', planned(5));
clinicalNotesRouter.get('/patient/:patientId', planned(5));
clinicalNotesRouter.post('/', requireRoles('doctor'), planned(5));
clinicalNotesRouter.patch('/:id', requireRoles('doctor'), planned(5));

export const attachmentsRouter = Router();
attachmentsRouter.use(requireAuth);
attachmentsRouter.get(
  '/patient/:patientId',
  requireRoles('receptionist', 'doctor', 'admin'),
  planned(3),
);
attachmentsRouter.post('/', requireRoles('receptionist', 'doctor', 'admin'), planned(3));
attachmentsRouter.delete('/:id', requireRoles('admin'), planned(3));

export const treatmentPlansRouter = Router();
treatmentPlansRouter.use(requireAuth);
treatmentPlansRouter.get(
  '/patient/:patientId',
  requireRoles('receptionist', 'doctor', 'admin'),
  planned(5),
);
treatmentPlansRouter.post('/', requireRoles('doctor', 'admin'), planned(5));
treatmentPlansRouter.patch('/:id', requireRoles('doctor', 'admin'), planned(5));

export const servicesRouter = Router();
servicesRouter.use(requireAuth);
servicesRouter.get('/', requireRoles('receptionist', 'doctor', 'admin'), planned(6));
servicesRouter.post('/', requireRoles('admin'), planned(6));
servicesRouter.patch('/:id', requireRoles('admin'), planned(6));
servicesRouter.delete('/:id', requireRoles('admin'), planned(6));

export const invoicesRouter = Router();
invoicesRouter.use(requireAuth);
invoicesRouter.get('/', requireRoles('receptionist', 'doctor', 'admin'), planned(6));
invoicesRouter.get('/:id', requireRoles('receptionist', 'doctor', 'admin'), planned(6));
invoicesRouter.post('/', requireRoles('receptionist', 'admin'), planned(6));
invoicesRouter.patch('/:id', requireRoles('receptionist', 'admin'), planned(6));
invoicesRouter.post('/:id/finalize', requireRoles('receptionist', 'admin'), planned(7));
invoicesRouter.post('/:id/credit-note', requireRoles('receptionist', 'admin'), planned(7));
invoicesRouter.delete('/:id', requireRoles('admin'), planned(7));

export const paymentsRouter = Router();
paymentsRouter.use(requireAuth);
paymentsRouter.get('/', requireRoles('receptionist', 'doctor', 'admin'), planned(6));
paymentsRouter.get('/summary', requireRoles('receptionist', 'doctor', 'admin'), planned(6));
paymentsRouter.get('/overdue', requireRoles('receptionist', 'doctor', 'admin'), planned(6));
paymentsRouter.post('/', requireRoles('receptionist', 'admin'), planned(6));
paymentsRouter.post('/:id/reverse', requireRoles('admin'), planned(6));
paymentsRouter.delete('/:id', requireRoles('admin'), planned(6));

export const installmentsRouter = Router();
installmentsRouter.use(requireAuth);
installmentsRouter.get('/', requireRoles('receptionist', 'doctor', 'admin'), planned(6));
installmentsRouter.post('/', requireRoles('receptionist', 'admin'), planned(6));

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
