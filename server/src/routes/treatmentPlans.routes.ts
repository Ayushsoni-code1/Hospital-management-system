import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateBody, validateParams } from '../middleware/validate.js';
import { TREATMENT_PLAN_STATUSES } from '../models/TreatmentPlan.js';
import {
  createTreatmentPlan,
  listTreatmentPlansByPatient,
  updateTreatmentPlan,
} from '../services/treatmentPlan.service.js';

const objectIdString = (label: string) =>
  z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), `Invalid ${label}`);

const patientIdParamsSchema = z.object({
  patientId: objectIdString('patient ID'),
});

const planIdParamsSchema = z.object({
  id: objectIdString('treatment plan ID'),
});

const createTreatmentPlanSchema = z
  .object({
    patientId: objectIdString('patient ID'),
    doctorId: objectIdString('doctor ID').optional(),
    title: z.string().trim().min(1, 'Treatment plan title is required').max(200),
    description: z.string().trim().max(1000).optional(),
    estimatedTotalPaise: z.number().int().min(0).default(0),
    status: z.enum(TREATMENT_PLAN_STATUSES).default('active'),
  })
  .strict();

const updateTreatmentPlanSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z
      .union([z.string().trim().max(1000), z.null()])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === null || v === '' ? null : v)),
    estimatedTotalPaise: z.number().int().min(0).optional(),
    status: z.enum(TREATMENT_PLAN_STATUSES).optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one field must be provided for update',
  });

export const treatmentPlansRouter = Router();

treatmentPlansRouter.use(requireAuth);

treatmentPlansRouter.get(
  '/patient/:patientId',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(patientIdParamsSchema),
  async (_req, res) => {
    const { patientId } = res.locals.params as z.infer<typeof patientIdParamsSchema>;
    const treatmentPlans = await listTreatmentPlansByPatient(patientId);
    res.json({ treatmentPlans });
  },
);

treatmentPlansRouter.post(
  '/',
  requireRoles('doctor', 'admin'),
  validateBody(createTreatmentPlanSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createTreatmentPlanSchema>;
    const treatmentPlan = await createTreatmentPlan(body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.status(201).json({ treatmentPlan });
  },
);

treatmentPlansRouter.patch(
  '/:id',
  requireRoles('doctor', 'admin'),
  validateParams(planIdParamsSchema),
  validateBody(updateTreatmentPlanSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof planIdParamsSchema>;
    const body = req.body as z.infer<typeof updateTreatmentPlanSchema>;
    const treatmentPlan = await updateTreatmentPlan(id, body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ treatmentPlan });
  },
);
