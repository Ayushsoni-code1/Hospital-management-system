import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import { APPOINTMENT_STATUSES } from '../models/Appointment.js';
import { VISIT_TYPES } from '../models/Visit.js';
import {
  checkInAppointment,
  createAppointment,
  deleteAppointment,
  listAppointments,
  updateAppointment,
} from '../services/appointment.service.js';
import { isValidISTDateKey } from '../utils/time.js';

const objectIdString = (label: string) =>
  z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), `Invalid ${label}`);

const dateISTSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .refine(isValidISTDateKey, 'Date must be a valid calendar date');

const appointmentIdParamsSchema = z.object({
  id: objectIdString('appointment ID'),
});

const listAppointmentsQuerySchema = z.object({
  bucket: z.enum(['all', 'active', 'overdue', 'today', 'upcoming', 'closed']).optional(),
  doctorId: objectIdString('doctor ID').optional(),
  patientId: objectIdString('patient ID').optional(),
  status: z.enum(APPOINTMENT_STATUSES).optional(),
  date: dateISTSchema.optional(),
  q: z.string().trim().max(120).optional(),
});

const createAppointmentBodySchema = z
  .object({
    patientId: objectIdString('patient ID'),
    doctorId: objectIdString('doctor ID').optional(),
    scheduledDateIST: dateISTSchema,
    visitType: z.enum(VISIT_TYPES).default('follow-up'),
    reason: z.string().trim().max(300).optional(),
    notes: z.string().trim().max(500).optional(),
    sourceVisitId: objectIdString('source visit ID').optional(),
    sourceNoteId: objectIdString('source clinical note ID').optional(),
  })
  .strict();

const clearableString = (max: number) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === null ? null : v));

const updateAppointmentBodySchema = z
  .object({
    scheduledDateIST: dateISTSchema.optional(),
    doctorId: objectIdString('doctor ID').optional(),
    visitType: z.enum(VISIT_TYPES).optional(),
    reason: clearableString(300),
    notes: clearableString(500),
    status: z.enum(APPOINTMENT_STATUSES).optional(),
    cancelledReason: clearableString(300),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one field must be provided for update',
  });

const checkInAppointmentBodySchema = z
  .object({
    queueStatus: z.enum(['Expected', 'Arrived', 'Waiting']).default('Waiting'),
    doctorId: objectIdString('doctor ID').optional(),
    chiefComplaint: z.string().trim().max(400).optional(),
  })
  .strict();

export const appointmentsRouter = Router();

appointmentsRouter.use(requireAuth);

appointmentsRouter.get(
  '/',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateQuery(listAppointmentsQuerySchema),
  async (req, res) => {
    const query = res.locals.query as z.infer<typeof listAppointmentsQuerySchema>;
    const result = await listAppointments(query, req.auth!);
    res.json(result);
  },
);

appointmentsRouter.post(
  '/',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateBody(createAppointmentBodySchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createAppointmentBodySchema>;
    const appointment = await createAppointment(body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.status(201).json({ appointment });
  },
);

appointmentsRouter.patch(
  '/:id',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(appointmentIdParamsSchema),
  validateBody(updateAppointmentBodySchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof appointmentIdParamsSchema>;
    const body = req.body as z.infer<typeof updateAppointmentBodySchema>;
    const appointment = await updateAppointment(id, body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ appointment });
  },
);

appointmentsRouter.post(
  '/:id/check-in',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(appointmentIdParamsSchema),
  validateBody(checkInAppointmentBodySchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof appointmentIdParamsSchema>;
    const body = req.body as z.infer<typeof checkInAppointmentBodySchema>;
    const result = await checkInAppointment(id, body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.status(201).json(result);
  },
);

appointmentsRouter.delete(
  '/:id',
  requireRoles('admin'),
  validateParams(appointmentIdParamsSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof appointmentIdParamsSchema>;
    await deleteAppointment(id, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ ok: true });
  },
);
