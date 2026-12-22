import { Router, type Request } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import { INVOICE_STATUSES } from '../models/Invoice.js';
import {
  createDraftInvoice,
  finalizeInvoice,
  getInvoiceById,
  getInvoicePdfBuffer,
  issueCreditNote,
  listInvoices,
  softDeleteInvoice,
  updateDraftInvoice,
  verifyInvoiceByToken,
} from '../services/billing.service.js';

const objectIdString = (label: string) =>
  z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), `Invalid ${label}`);

const idParamsSchema = z.object({
  id: objectIdString('invoice ID'),
});

const invoiceItemSchema = z
  .object({
    serviceId: objectIdString('service ID').optional(),
    medicineId: objectIdString('medicine ID').optional(),
    description: z.string().trim().max(240).optional(),
    quantity: z.number().int().min(1).max(1000).default(1),
    ratePaise: z.number().int('Rate must be an integer in paise').min(0).optional(),
    discountPaise: z.number().int('Discount must be an integer in paise').min(0).default(0),
    taxPct: z.number().min(0).max(100).optional(),
  })
  .strict()
  .refine(
    (item) =>
      Boolean(item.serviceId) ||
      (Boolean(item.description?.trim()) && item.ratePaise !== undefined),
    {
      message: 'Custom line items require both description and ratePaise',
    },
  );

const createInvoiceSchema = z
  .object({
    patientId: objectIdString('patient ID'),
    visitId: objectIdString('visit ID').optional(),
    planId: objectIdString('treatment plan ID').optional(),
    doctorId: objectIdString('doctor ID').optional(),
    items: z.array(invoiceItemSchema).min(1, 'At least one invoice item is required').max(100),
    invoiceDiscountPaise: z.number().int().min(0).default(0),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

const updateInvoiceSchema = z
  .object({
    items: z.array(invoiceItemSchema).min(1).max(100).optional(),
    invoiceDiscountPaise: z.number().int().min(0).optional(),
    notes: z.union([z.string().trim().max(500), z.null()]).optional(),
    doctorId: z.union([objectIdString('doctor ID'), z.null()]).optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one field must be provided for update',
  });

const listInvoicesQuerySchema = z.object({
  patientId: objectIdString('patient ID').optional(),
  visitId: objectIdString('visit ID').optional(),
  status: z.enum(INVOICE_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

const verifyTokenParamsSchema = z.object({
  token: z
    .string()
    .trim()
    .min(16, 'Invalid verification token')
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/, 'Invalid verification token'),
});

const creditNoteSchema = z
  .object({
    reason: z.string().trim().min(3, 'Credit note reason is required (min 3 characters)').max(500),
    createReplacement: z.boolean().optional(),
    replacementItems: z.array(invoiceItemSchema).min(1).max(100).optional(),
    replacementInvoiceDiscountPaise: z.number().int().min(0).optional(),
    replacementNotes: z.string().trim().max(500).optional(),
    replacementDoctorId: objectIdString('doctor ID').optional(),
  })
  .strict();

const pdfQuerySchema = z.object({
  duplicate: z.enum(['true', 'false']).optional(),
  preview: z.enum(['true', 'false']).optional(),
});

function resolveClientOrigin(req: Request): string | undefined {
  const reqOrigin = req.get('origin');
  if (reqOrigin && env.CLIENT_ORIGINS.includes(reqOrigin)) {
    return reqOrigin;
  }
  const referer = req.get('referer');
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (env.CLIENT_ORIGINS.includes(refOrigin)) {
        return refOrigin;
      }
    } catch {
      // Ignore malformed referer header
    }
  }
  return env.CLIENT_ORIGINS[0];
}

export const invoicesRouter = Router();

// Public QR verification endpoint — returns ONLY invoiceNo, date, amount, clinicName (zero PII/medical data)
invoicesRouter.get('/verify/:token', validateParams(verifyTokenParamsSchema), async (_req, res) => {
  const { token } = res.locals.params as z.infer<typeof verifyTokenParamsSchema>;
  const verification = await verifyInvoiceByToken(token);
  res.setHeader('Cache-Control', 'no-store');
  res.json(verification);
});

invoicesRouter.use(requireAuth);

invoicesRouter.get(
  '/',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateQuery(listInvoicesQuerySchema),
  async (_req, res) => {
    const query = res.locals.query as z.infer<typeof listInvoicesQuerySchema>;
    const result = await listInvoices(query);
    res.json(result);
  },
);

invoicesRouter.get(
  '/:id',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(idParamsSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const detail = await getInvoiceById(id, resolveClientOrigin(req));
    res.json(detail);
  },
);

invoicesRouter.get(
  '/:id/pdf',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(idParamsSchema),
  validateQuery(pdfQuerySchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const query = res.locals.query as z.infer<typeof pdfQuerySchema>;
    const result = await getInvoicePdfBuffer(id, {
      duplicate: query.duplicate === 'true',
      preview: query.preview === 'true',
      originOverride: resolveClientOrigin(req),
    });
    const safeFilename = result.invoiceNo.replace(/[^A-Za-z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename}.pdf"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Duplicate-Copy', result.isDuplicate ? 'true' : 'false');
    res.setHeader('X-PDF-Engine', result.engine);
    res.send(result.buffer);
  },
);

invoicesRouter.post(
  '/',
  requireRoles('receptionist', 'admin'),
  validateBody(createInvoiceSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createInvoiceSchema>;
    const invoice = await createDraftInvoice(body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.status(201).json({ invoice });
  },
);

invoicesRouter.patch(
  '/:id',
  requireRoles('receptionist', 'admin'),
  validateParams(idParamsSchema),
  validateBody(updateInvoiceSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const body = req.body as z.infer<typeof updateInvoiceSchema>;
    const invoice = await updateDraftInvoice(id, body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ invoice });
  },
);

invoicesRouter.post(
  '/:id/finalize',
  requireRoles('receptionist', 'admin'),
  validateParams(idParamsSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const result = await finalizeInvoice(
      id,
      req.auth!,
      {
        ip: req.ip ?? 'unknown',
        userAgent: req.get('user-agent'),
      },
      resolveClientOrigin(req),
    );
    res.json(result);
  },
);

invoicesRouter.post(
  '/:id/credit-note',
  requireRoles('receptionist', 'admin'),
  validateParams(idParamsSchema),
  validateBody(creditNoteSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const body = req.body as z.infer<typeof creditNoteSchema>;
    const result = await issueCreditNote(
      id,
      body,
      req.auth!,
      {
        ip: req.ip ?? 'unknown',
        userAgent: req.get('user-agent'),
      },
      resolveClientOrigin(req),
    );
    res.status(201).json(result);
  },
);

invoicesRouter.delete(
  '/:id',
  requireRoles('admin'),
  validateParams(idParamsSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    await softDeleteInvoice(id, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ ok: true });
  },
);
