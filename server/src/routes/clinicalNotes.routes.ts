import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateBody, validateParams } from '../middleware/validate.js';
import {
  createClinicalNote,
  getClinicalNoteByVisit,
  listClinicalNotesByPatient,
  updateClinicalNote,
} from '../services/clinicalNote.service.js';

const objectIdString = (label: string) =>
  z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), `Invalid ${label}`);

const visitIdParamsSchema = z.object({
  visitId: objectIdString('visit ID'),
});

const patientIdParamsSchema = z.object({
  patientId: objectIdString('patient ID'),
});

const noteIdParamsSchema = z.object({
  id: objectIdString('clinical note ID'),
});

const optionalDateSchema = z
  .union([z.string().trim(), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === '' || v === null ? null : v))
  .refine(
    (v) => {
      if (v === undefined || v === null) return true;
      const d = new Date(v);
      return !Number.isNaN(d.getTime());
    },
    { message: 'Follow-up date must be a valid date' },
  )
  .transform((v) => (v === undefined ? undefined : v === null ? null : new Date(v)));

const prescriptionLineSchema = z
  .object({
    drug: z.string().trim().min(1, 'Drug name is required').max(160),
    dose: z.string().trim().max(120).default(''),
    frequency: z.string().trim().max(120).default(''),
    duration: z.string().trim().max(120).default(''),
    instructions: z.string().trim().max(300).optional(),
  })
  .strict();

const createClinicalNoteSchema = z
  .object({
    visitId: objectIdString('visit ID'),
    diagnosis: z.string().trim().max(500).optional(),
    treatmentDone: z.string().trim().max(1000).optional(),
    prescription: z.array(prescriptionLineSchema).max(50).default([]),
    sharedNotes: z.string().trim().max(4000).optional(),
    privateNote: z.string().trim().max(4000).optional(),
    followUpDate: optionalDateSchema,
  })
  .strict();

const clearableString = (max: number) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === null || v === '' ? null : v));

const updateClinicalNoteSchema = z
  .object({
    diagnosis: clearableString(500),
    treatmentDone: clearableString(1000),
    prescription: z.array(prescriptionLineSchema).max(50).optional(),
    sharedNotes: clearableString(4000),
    privateNote: clearableString(4000),
    followUpDate: optionalDateSchema,
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one field must be provided for update',
  });

export const clinicalNotesRouter = Router();

clinicalNotesRouter.use(requireAuth, requireRoles('doctor', 'admin'));

clinicalNotesRouter.get(
  '/visit/:visitId',
  validateParams(visitIdParamsSchema),
  async (req, res) => {
    const { visitId } = res.locals.params as z.infer<typeof visitIdParamsSchema>;
    const note = await getClinicalNoteByVisit(visitId, req.auth!);
    res.json({ note });
  },
);

clinicalNotesRouter.get(
  '/patient/:patientId',
  validateParams(patientIdParamsSchema),
  async (req, res) => {
    const { patientId } = res.locals.params as z.infer<typeof patientIdParamsSchema>;
    const notes = await listClinicalNotesByPatient(patientId, req.auth!);
    res.json({ notes });
  },
);

clinicalNotesRouter.post(
  '/',
  requireRoles('doctor'),
  validateBody(createClinicalNoteSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createClinicalNoteSchema>;
    const note = await createClinicalNote(body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.status(201).json({ note });
  },
);

clinicalNotesRouter.patch(
  '/:id',
  requireRoles('doctor'),
  validateParams(noteIdParamsSchema),
  validateBody(updateClinicalNoteSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof noteIdParamsSchema>;
    const body = req.body as z.infer<typeof updateClinicalNoteSchema>;
    const note = await updateClinicalNote(id, body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ note });
  },
);
