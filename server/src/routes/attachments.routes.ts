import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { uploadSingleFile } from '../middleware/upload.js';
import { validateParams } from '../middleware/validate.js';
import { ATTACHMENT_KINDS, Attachment } from '../models/Attachment.js';
import { Patient } from '../models/Patient.js';
import { Visit } from '../models/Visit.js';
import { markSoftDeleted } from '../models/plugins/softDelete.js';
import { recordAudit } from '../services/audit.service.js';
import { serializeAttachment } from '../services/patient.service.js';
import { saveUploadedBuffer } from '../services/storage.service.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';

const patientIdParamSchema = z.object({
  patientId: z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid patient ID'),
});

const attachmentIdParamSchema = z.object({
  id: z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid attachment ID'),
});

const uploadAttachmentBodySchema = z
  .object({
    patientId: z
      .string()
      .refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid patient ID'),
    visitId: z
      .string()
      .optional()
      .transform((v) => (v === '' ? undefined : v))
      .refine((v) => v === undefined || mongoose.Types.ObjectId.isValid(v), 'Invalid visit ID'),
    kind: z.enum(ATTACHMENT_KINDS),
    title: z
      .string()
      .trim()
      .max(160)
      .optional()
      .transform((v) => (v === '' ? undefined : v)),
  })
  .strict();

export const attachmentsRouter = Router();

attachmentsRouter.use(requireAuth);

attachmentsRouter.get(
  '/patient/:patientId',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(patientIdParamSchema),
  async (_req, res) => {
    const { patientId } = res.locals.params as z.infer<typeof patientIdParamSchema>;
    const patient = await Patient.findById(patientId).select('_id');
    if (!patient) {
      throw new NotFoundError('Patient not found');
    }

    const docs = await Attachment.find({ patientId: patient._id }).sort({ createdAt: -1 });
    res.json({ attachments: docs.map(serializeAttachment) });
  },
);

attachmentsRouter.post(
  '/',
  requireRoles('receptionist', 'doctor', 'admin'),
  uploadSingleFile,
  async (req, res) => {
    if (!req.file) {
      throw new BadRequestError('Attachment file is required');
    }

    const parsed = uploadAttachmentBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new BadRequestError(
        'Validation failed',
        parsed.error.issues.map((issue) => ({
          path: issue.path.map(String).join('.'),
          message: issue.message,
        })),
        'VALIDATION_ERROR',
      );
    }

    const body = parsed.data;
    const patient = await Patient.findById(body.patientId).select('_id');
    if (!patient) {
      throw new NotFoundError('Patient not found');
    }

    let validatedVisitId: mongoose.Types.ObjectId | undefined;
    if (body.visitId) {
      const visit = await Visit.findById(body.visitId).select('_id patientId');
      if (!visit) {
        throw new NotFoundError('Visit not found');
      }
      if (String(visit.patientId) !== String(patient._id)) {
        throw new BadRequestError('Visit does not belong to this patient');
      }
      validatedVisitId = visit._id;
    }

    const saved = await saveUploadedBuffer(req.file.buffer, req.file.mimetype, {
      strictImageValidation: true,
    });

    const sanitizedOriginalName = req.file.originalname
      .replace(/[^\w.\-()\s]/g, '')
      .trim()
      .slice(0, 200);

    const attachment = await Attachment.create({
      patientId: patient._id,
      visitId: validatedVisitId,
      kind: body.kind,
      title: body.title ?? (sanitizedOriginalName || undefined),
      originalName: sanitizedOriginalName || undefined,
      storageKey: saved.storageKey,
      mime: saved.mime,
      size: saved.size,
      uploadedBy: new mongoose.Types.ObjectId(req.auth!.id),
    });

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'attachment.create',
      entity: 'Attachment',
      entityId: attachment.id,
      diff: {
        patientId: body.patientId,
        kind: body.kind,
        mime: saved.mime,
        size: saved.size,
      },
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    res.status(201).json({ attachment: serializeAttachment(attachment) });
  },
);

attachmentsRouter.delete(
  '/:id',
  requireRoles('admin'),
  validateParams(attachmentIdParamSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof attachmentIdParamSchema>;
    const attachment = await Attachment.findById(id);
    if (!attachment) {
      throw new NotFoundError('Attachment not found');
    }

    await markSoftDeleted(attachment, req.auth!.id);

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'attachment.soft_delete',
      entity: 'Attachment',
      entityId: attachment.id,
      diff: { patientId: String(attachment.patientId), kind: attachment.kind },
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    res.json({ ok: true });
  },
);
