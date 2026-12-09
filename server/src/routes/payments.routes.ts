import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import { PAYMENT_MODES, REVERSAL_REQUEST_STATUSES } from '../models/Payment.js';
import {
  approvePaymentReversal,
  getOverdueInstallments,
  getPaymentReceiptPdfBuffer,
  getPaymentsSummary,
  listPayments,
  recordPayment,
  rejectPaymentReversal,
  requestPaymentReversal,
  softDeletePayment,
} from '../services/billing.service.js';
import { isValidISTDateKey } from '../utils/time.js';

const objectIdString = (label: string) =>
  z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), `Invalid ${label}`);

const idParamsSchema = z.object({
  id: objectIdString('payment ID'),
});

const dateISTSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .refine(isValidISTDateKey, 'Date must be a valid calendar date');

const listPaymentsQuerySchema = z.object({
  patientId: objectIdString('patient ID').optional(),
  invoiceId: objectIdString('invoice ID').optional(),
  reversalStatus: z.enum(REVERSAL_REQUEST_STATUSES).optional(),
  dateIST: dateISTSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const summaryQuerySchema = z.object({
  dateIST: dateISTSchema.optional(),
});

const recordPaymentSchema = z
  .object({
    invoiceId: objectIdString('invoice ID'),
    amountPaise: z
      .number()
      .int('Amount must be an integer in paise')
      .positive('Amount must be > 0'),
    mode: z.enum(PAYMENT_MODES),
    reference: z.string().trim().max(120).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

const requestReversalSchema = z
  .object({
    reason: z.string().trim().min(3, 'Reason is required').max(300),
  })
  .strict();

const approveReversalSchema = z
  .object({
    reason: z.string().trim().min(3, 'Reason is required').max(300).optional(),
  })
  .strict();

const rejectReversalSchema = z
  .object({
    reason: z.string().trim().min(3, 'Reason is required').max(300),
  })
  .strict();

export const paymentsRouter = Router();

paymentsRouter.use(requireAuth);

paymentsRouter.get(
  '/',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateQuery(listPaymentsQuerySchema),
  async (_req, res) => {
    const query = res.locals.query as z.infer<typeof listPaymentsQuerySchema>;
    const result = await listPayments(query);
    res.json(result);
  },
);

paymentsRouter.get(
  '/summary',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateQuery(summaryQuerySchema),
  async (_req, res) => {
    const query = res.locals.query as z.infer<typeof summaryQuerySchema>;
    const summary = await getPaymentsSummary(query.dateIST);
    res.json(summary);
  },
);

paymentsRouter.get(
  '/overdue',
  requireRoles('receptionist', 'doctor', 'admin'),
  async (_req, res) => {
    const overdue = await getOverdueInstallments();
    res.json(overdue);
  },
);

paymentsRouter.get(
  '/:id/receipt',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(idParamsSchema),
  async (_req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const { buffer, receiptNo } = await getPaymentReceiptPdfBuffer(id);
    const safeFilename = `${receiptNo.replace(/[^A-Za-z0-9_-]+/g, '-')}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
    res.send(buffer);
  },
);

paymentsRouter.post(
  '/',
  requireRoles('receptionist', 'admin'),
  validateBody(recordPaymentSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof recordPaymentSchema>;
    const result = await recordPayment(body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.status(201).json(result);
  },
);

paymentsRouter.post(
  '/:id/request-reversal',
  requireRoles('receptionist', 'admin'),
  validateParams(idParamsSchema),
  validateBody(requestReversalSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const body = req.body as z.infer<typeof requestReversalSchema>;
    const payment = await requestPaymentReversal(id, body.reason, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ payment });
  },
);

paymentsRouter.post(
  '/:id/reverse',
  requireRoles('admin'),
  validateParams(idParamsSchema),
  validateBody(approveReversalSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const body = req.body as z.infer<typeof approveReversalSchema>;
    const result = await approvePaymentReversal(id, body.reason, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.status(201).json(result);
  },
);

paymentsRouter.post(
  '/:id/reject-reversal',
  requireRoles('admin'),
  validateParams(idParamsSchema),
  validateBody(rejectReversalSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const body = req.body as z.infer<typeof rejectReversalSchema>;
    const payment = await rejectPaymentReversal(id, body.reason, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ payment });
  },
);

paymentsRouter.delete(
  '/:id',
  requireRoles('admin'),
  validateParams(idParamsSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    await softDeletePayment(id, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ ok: true });
  },
);
