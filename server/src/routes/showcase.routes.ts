import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { uploadSingleFile } from '../middleware/upload.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import { PATIENT_GENDERS } from '../models/Patient.js';
import { SHOWCASE_IMAGE_KINDS, SHOWCASE_STATUSES } from '../models/ShowcaseCase.js';
import { verifyKioskToken } from '../services/kioskToken.service.js';
import { ensureDefaultClinicSettings } from '../services/seed.service.js';
import {
  addShowcaseImage,
  approveShowcaseCase,
  createShowcaseCase,
  getShowcaseCaseById,
  listPublishedShowcaseCases,
  listShowcaseDrafts,
  removeShowcaseImage,
  softDeleteShowcaseCase,
  submitShowcaseForApproval,
  unpublishShowcaseCase,
  updateShowcaseCase,
  updateShowcaseImageMeta,
  uploadShowcaseConsentFile,
  withdrawShowcaseConsent,
} from '../services/showcase.service.js';
import { createSignedReadUrl } from '../services/storage.service.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';

const objectIdString = (label: string) =>
  z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), `Invalid ${label}`);

const caseIdParamsSchema = z.object({
  id: objectIdString('showcase case ID'),
});

const imageParamsSchema = z.object({
  id: objectIdString('showcase case ID'),
  imageId: objectIdString('image ID'),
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
    { message: 'Consent date must be a valid date' },
  )
  .transform((v) => (v === undefined ? undefined : v === null ? null : new Date(v)));

const publicQuerySchema = z.object({
  tag: z.string().trim().max(60).optional(),
});

const kioskQuerySchema = z.object({
  tag: z.string().trim().max(60).optional(),
  token: z.string().trim().max(256).optional(),
});

const draftsQuerySchema = z.object({
  status: z.enum(SHOWCASE_STATUSES).optional(),
  doctorId: objectIdString('doctor ID').optional(),
  tag: z.string().trim().max(60).optional(),
});

const createShowcaseSchema = z
  .object({
    doctorId: objectIdString('doctor ID').optional(),
    title: z.string().trim().min(3, 'Title must be at least 3 characters').max(160),
    tags: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
    story: z
      .object({
        problem: z.string().trim().max(2000).default(''),
        treatment: z.string().trim().max(2000).default(''),
        outcome: z.string().trim().max(2000).default(''),
      })
      .strict(),
    durationText: z.string().trim().max(120).optional(),
    ageBand: z.string().trim().max(40).optional(),
    gender: z.enum(PATIENT_GENDERS).optional(),
    identifiersRemoved: z.boolean().optional(),
    consent: z
      .object({
        obtained: z.boolean(),
        date: optionalDateSchema,
        recordedBy: z.string().trim().max(120).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const updateShowcaseSchema = z
  .object({
    title: z.string().trim().min(3).max(160).optional(),
    tags: z.array(z.string().trim().min(1).max(60)).max(10).optional(),
    story: z
      .object({
        problem: z.string().trim().max(2000).optional(),
        treatment: z.string().trim().max(2000).optional(),
        outcome: z.string().trim().max(2000).optional(),
      })
      .strict()
      .optional(),
    durationText: z.string().trim().max(120).optional(),
    ageBand: z.union([z.string().trim().max(40), z.null()]).optional(),
    gender: z.union([z.enum(PATIENT_GENDERS), z.null()]).optional(),
    identifiersRemoved: z.boolean().optional(),
    consent: z
      .object({
        obtained: z.boolean().optional(),
        date: optionalDateSchema,
        recordedBy: z.union([z.string().trim().max(120), z.null()]).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

const uploadImageFieldsSchema = z
  .object({
    kind: z.enum(SHOWCASE_IMAGE_KINDS),
    alt: z.string().trim().min(1, 'Alt text is required').max(240),
    caption: z.string().trim().max(240).optional(),
  })
  .strict();

const updateImageMetaSchema = z
  .object({
    kind: z.enum(SHOWCASE_IMAGE_KINDS).optional(),
    alt: z.string().trim().min(1, 'Alt text cannot be empty').max(240).optional(),
    caption: z.string().trim().max(240).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

const withdrawConsentSchema = z
  .object({
    reason: z.string().trim().max(400).optional(),
  })
  .strict()
  .optional()
  .default({});

export const showcaseRouter = Router();

showcaseRouter.get('/public', validateQuery(publicQuerySchema), async (_req, res) => {
  const query = res.locals.query as z.infer<typeof publicQuerySchema>;
  const { settings } = await ensureDefaultClinicSettings();
  if (!settings.showcasePublic) {
    throw new NotFoundError('Public showcase is currently disabled');
  }

  const data = await listPublishedShowcaseCases({ tag: query.tag });
  res.json({
    ...data,
    clinic: {
      name: settings.name,
      logoUrl: settings.logoKey ? createSignedReadUrl(settings.logoKey, 900) : null,
    },
  });
});

showcaseRouter.get('/kiosk', validateQuery(kioskQuerySchema), async (req, res) => {
  const query = res.locals.query as z.infer<typeof kioskQuerySchema>;
  const authHeader = req.get('authorization');
  const bearer =
    authHeader && authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : undefined;
  const rawToken = req.get('x-kiosk-token') ?? bearer ?? query.token;

  const kioskMeta = await verifyKioskToken(rawToken);
  const data = await listPublishedShowcaseCases({ tag: query.tag });

  res.json({
    ...data,
    clinic: kioskMeta.clinic,
    kioskLabel: kioskMeta.kioskLabel,
  });
});

showcaseRouter.use(requireAuth, requireRoles('doctor', 'admin'));

showcaseRouter.get('/drafts', validateQuery(draftsQuerySchema), async (req, res) => {
  const query = res.locals.query as z.infer<typeof draftsQuerySchema>;
  const result = await listShowcaseDrafts(query, req.auth!);
  res.json(result);
});

showcaseRouter.get('/', validateQuery(publicQuerySchema), async (_req, res) => {
  const query = res.locals.query as z.infer<typeof publicQuerySchema>;
  const result = await listPublishedShowcaseCases({ tag: query.tag });
  res.json(result);
});

showcaseRouter.get('/:id', validateParams(caseIdParamsSchema), async (req, res) => {
  const { id } = res.locals.params as z.infer<typeof caseIdParamsSchema>;
  const result = await getShowcaseCaseById(id, req.auth!);
  res.json(result);
});

showcaseRouter.post('/', validateBody(createShowcaseSchema), async (req, res) => {
  const body = req.body as z.infer<typeof createShowcaseSchema>;
  const caseItem = await createShowcaseCase(
    {
      ...body,
      consent: body.consent
        ? {
            obtained: body.consent.obtained,
            date: body.consent.date ?? undefined,
            recordedBy: body.consent.recordedBy,
          }
        : undefined,
    },
    req.auth!,
    {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    },
  );
  res.status(201).json({ caseItem });
});

showcaseRouter.patch(
  '/:id',
  validateParams(caseIdParamsSchema),
  validateBody(updateShowcaseSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof caseIdParamsSchema>;
    const body = req.body as z.infer<typeof updateShowcaseSchema>;
    const caseItem = await updateShowcaseCase(id, body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ caseItem });
  },
);

showcaseRouter.post(
  '/:id/images',
  validateParams(caseIdParamsSchema),
  uploadSingleFile,
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof caseIdParamsSchema>;
    if (!req.file) {
      throw new BadRequestError('Showcase image file is required');
    }

    const parsed = uploadImageFieldsSchema.safeParse(req.body);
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

    const caseItem = await addShowcaseImage(
      id,
      { buffer: req.file.buffer, mimetype: req.file.mimetype },
      parsed.data,
      req.auth!,
      {
        ip: req.ip ?? 'unknown',
        userAgent: req.get('user-agent'),
      },
    );
    res.status(201).json({ caseItem });
  },
);

showcaseRouter.patch(
  '/:id/images/:imageId',
  validateParams(imageParamsSchema),
  validateBody(updateImageMetaSchema),
  async (req, res) => {
    const { id, imageId } = res.locals.params as z.infer<typeof imageParamsSchema>;
    const body = req.body as z.infer<typeof updateImageMetaSchema>;
    const caseItem = await updateShowcaseImageMeta(id, imageId, body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ caseItem });
  },
);

showcaseRouter.delete(
  '/:id/images/:imageId',
  validateParams(imageParamsSchema),
  async (req, res) => {
    const { id, imageId } = res.locals.params as z.infer<typeof imageParamsSchema>;
    const caseItem = await removeShowcaseImage(id, imageId, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ caseItem });
  },
);

showcaseRouter.post(
  '/:id/consent-file',
  validateParams(caseIdParamsSchema),
  uploadSingleFile,
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof caseIdParamsSchema>;
    if (!req.file) {
      throw new BadRequestError('Scanned consent form file is required');
    }
    const caseItem = await uploadShowcaseConsentFile(
      id,
      { buffer: req.file.buffer, mimetype: req.file.mimetype },
      req.auth!,
      {
        ip: req.ip ?? 'unknown',
        userAgent: req.get('user-agent'),
      },
    );
    res.json({ caseItem });
  },
);

showcaseRouter.post('/:id/submit', validateParams(caseIdParamsSchema), async (req, res) => {
  const { id } = res.locals.params as z.infer<typeof caseIdParamsSchema>;
  const caseItem = await submitShowcaseForApproval(id, req.auth!, {
    ip: req.ip ?? 'unknown',
    userAgent: req.get('user-agent'),
  });
  res.json({ caseItem });
});

showcaseRouter.post(
  '/:id/approve',
  requireRoles('admin'),
  validateParams(caseIdParamsSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof caseIdParamsSchema>;
    const caseItem = await approveShowcaseCase(id, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ caseItem });
  },
);

showcaseRouter.post('/:id/unpublish', validateParams(caseIdParamsSchema), async (req, res) => {
  const { id } = res.locals.params as z.infer<typeof caseIdParamsSchema>;
  const caseItem = await unpublishShowcaseCase(id, req.auth!, {
    ip: req.ip ?? 'unknown',
    userAgent: req.get('user-agent'),
  });
  res.json({ caseItem });
});

showcaseRouter.post(
  '/:id/withdraw-consent',
  requireRoles('admin'),
  validateParams(caseIdParamsSchema),
  validateBody(withdrawConsentSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof caseIdParamsSchema>;
    const body = req.body as z.infer<typeof withdrawConsentSchema>;
    const caseItem = await withdrawShowcaseConsent(id, body.reason ?? '', req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ caseItem });
  },
);

showcaseRouter.delete(
  '/:id',
  requireRoles('admin'),
  validateParams(caseIdParamsSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof caseIdParamsSchema>;
    await softDeleteShowcaseCase(id, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ ok: true });
  },
);
