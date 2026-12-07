import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import { markSoftDeleted } from '../models/plugins/softDelete.js';
import { VISIT_STATUSES, VISIT_TYPES, Visit } from '../models/Visit.js';
import { emitClinicSnapshotRefresh } from '../realtime/socketBus.js';
import { recordAudit } from '../services/audit.service.js';
import {
  createVisit,
  listVisits,
  transitionVisitStatus,
  updateVisitVitals,
} from '../services/visit.service.js';
import { NotFoundError } from '../utils/errors.js';

const objectIdString = (label: string) =>
  z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), `Invalid ${label}`);

const visitIdParamsSchema = z.object({
  id: objectIdString('visit ID'),
});

const listVisitsQuerySchema = z.object({
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
    .optional(),
  doctorId: objectIdString('doctor ID').optional(),
  status: z.enum(VISIT_STATUSES).optional(),
  patientId: objectIdString('patient ID').optional(),
  includeReview: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? true : v === 'true')),
});

const createVisitBodySchema = z
  .object({
    patientId: objectIdString('patient ID'),
    doctorId: objectIdString('doctor ID'),
    type: z.enum(VISIT_TYPES).default('new'),
    chiefComplaint: z.string().trim().max(400).optional(),
    status: z.enum(['Expected', 'Arrived', 'Waiting']).default('Waiting'),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

const updateVisitStatusBodySchema = z
  .object({
    status: z.enum(VISIT_STATUSES),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

const clearableNumber = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === '' ? null : v),
    z.union([z.number().min(min).max(max), z.null()]).optional(),
  );

const updateVisitVitalsBodySchema = z
  .object({
    tempC: clearableNumber(25, 45),
    bpSystolic: clearableNumber(40, 300),
    bpDiastolic: clearableNumber(20, 200),
    pulseBpm: clearableNumber(20, 250),
    spo2Pct: clearableNumber(30, 100),
    weightKg: clearableNumber(0.5, 400),
    heightCm: clearableNumber(20, 260),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one vital measurement must be provided',
  });

export const visitsRouter = Router();

visitsRouter.use(requireAuth);

visitsRouter.get(
  '/',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateQuery(listVisitsQuerySchema),
  async (req, res) => {
    const query = res.locals.query as z.infer<typeof listVisitsQuerySchema>;
    const result = await listVisits(query, req.auth!);
    res.json(result);
  },
);

visitsRouter.post(
  '/',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateBody(createVisitBodySchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createVisitBodySchema>;
    const visit = await createVisit(body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.status(201).json({ visit });
  },
);

visitsRouter.patch(
  '/:id/status',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(visitIdParamsSchema),
  validateBody(updateVisitStatusBodySchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof visitIdParamsSchema>;
    const body = req.body as z.infer<typeof updateVisitStatusBodySchema>;
    const visit = await transitionVisitStatus(id, body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ visit });
  },
);

visitsRouter.patch(
  '/:id/vitals',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(visitIdParamsSchema),
  validateBody(updateVisitVitalsBodySchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof visitIdParamsSchema>;
    const body = req.body as z.infer<typeof updateVisitVitalsBodySchema>;
    const visit = await updateVisitVitals(id, body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ visit });
  },
);

visitsRouter.delete(
  '/:id',
  requireRoles('admin'),
  validateParams(visitIdParamsSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof visitIdParamsSchema>;
    const visit = await Visit.findById(id);
    if (!visit) {
      throw new NotFoundError('Visit not found');
    }

    await markSoftDeleted(visit, req.auth!.id);

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'visit.soft_delete',
      entity: 'Visit',
      entityId: visit.id,
      diff: { date: visit.date, status: visit.status },
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    emitClinicSnapshotRefresh(visit.date, String(visit.doctorId));
    res.json({ ok: true });
  },
);
