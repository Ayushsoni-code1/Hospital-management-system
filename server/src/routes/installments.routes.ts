import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import { INSTALLMENT_FREQUENCIES } from '../models/InstallmentPlan.js';
import { PAYMENT_MODES } from '../models/Payment.js';
import { createInstallmentPlan, listInstallmentPlans } from '../services/billing.service.js';
import { isValidISTDateKey } from '../utils/time.js';

const objectIdString = (label: string) =>
  z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), `Invalid ${label}`);

const dateISTSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .refine(isValidISTDateKey, 'Date must be a valid calendar date');

const listInstallmentsQuerySchema = z.object({
  patientId: objectIdString('patient ID').optional(),
  invoiceId: objectIdString('invoice ID').optional(),
});

const createInstallmentPlanSchema = z
  .object({
    invoiceId: objectIdString('invoice ID'),
    downPaymentPaise: z.number().int('Down payment must be an integer in paise').min(0).default(0),
    numberOfInstallments: z.number().int().min(1).max(60),
    frequency: z.enum(INSTALLMENT_FREQUENCIES),
    firstDueDate: dateISTSchema.optional(),
    customDates: z.array(dateISTSchema).min(1).max(60).optional(),
    downPaymentMode: z.enum(PAYMENT_MODES).optional(),
    downPaymentReference: z.string().trim().max(120).optional(),
    downPaymentNote: z.string().trim().max(300).optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.frequency !== 'custom' ||
      (Array.isArray(data.customDates) && data.customDates.length === data.numberOfInstallments),
    {
      message: 'Custom frequency requires customDates matching numberOfInstallments',
      path: ['customDates'],
    },
  );

export const installmentsRouter = Router();

installmentsRouter.use(requireAuth);

installmentsRouter.get(
  '/',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateQuery(listInstallmentsQuerySchema),
  async (_req, res) => {
    const query = res.locals.query as z.infer<typeof listInstallmentsQuerySchema>;
    const result = await listInstallmentPlans(query);
    res.json(result);
  },
);

installmentsRouter.post(
  '/',
  requireRoles('receptionist', 'admin'),
  validateBody(createInstallmentPlanSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createInstallmentPlanSchema>;
    const result = await createInstallmentPlan(body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.status(201).json(result);
  },
);
