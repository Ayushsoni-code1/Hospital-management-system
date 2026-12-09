import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import { INVOICE_STATUSES } from '../models/Invoice.js';
import {
  createDraftInvoice,
  getInvoiceById,
  listInvoices,
  updateDraftInvoice,
} from '../services/billing.service.js';
import { NotImplementedError } from '../utils/errors.js';

const objectIdString = (label: string) =>
  z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), `Invalid ${label}`);

const idParamsSchema = z.object({
  id: objectIdString('invoice ID'),
});

const invoiceItemSchema = z
  .object({
    serviceId: objectIdString('service ID').optional(),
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

export const invoicesRouter = Router();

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
  async (_req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const detail = await getInvoiceById(id);
    res.json(detail);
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

// Phase 7 endpoints
invoicesRouter.post('/:id/finalize', requireRoles('receptionist', 'admin'), () => {
  throw new NotImplementedError('Endpoint scheduled for Phase 7');
});
invoicesRouter.post('/:id/credit-note', requireRoles('receptionist', 'admin'), () => {
  throw new NotImplementedError('Endpoint scheduled for Phase 7');
});
invoicesRouter.delete('/:id', requireRoles('admin'), () => {
  throw new NotImplementedError('Endpoint scheduled for Phase 7');
});
