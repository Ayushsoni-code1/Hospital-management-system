import { Router, type Request } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import { MEDICINE_UNITS } from '../models/Medicine.js';
import { DISPENSE_STATUSES } from '../models/MedicineDispense.js';
import { PAYMENT_MODES } from '../models/Payment.js';
import {
  cancelMedicineDispense,
  createMedicine,
  createMedicineDispense,
  getDispenseSummary,
  getPrescriptionsForDispense,
  listDispenses,
  listMedicines,
  softDeleteMedicine,
  updateMedicine,
} from '../services/pharmacy.service.js';

const objectIdString = (label: string) =>
  z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), `Invalid ${label}`);

const idParamsSchema = z.object({
  id: objectIdString('ID'),
});

const patientIdParamsSchema = z.object({
  patientId: objectIdString('patient ID'),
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
    { message: 'Expiry date must be a valid date' },
  )
  .transform((v) => (v === undefined ? undefined : v === null ? null : new Date(v)));

const listMedicinesQuerySchema = z.object({
  activeOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  lowStockOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  inStockOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  q: z.string().trim().max(120).optional(),
});

const createMedicineSchema = z
  .object({
    name: z.string().trim().min(1, 'Medicine name is required').max(160),
    genericName: z.string().trim().max(160).optional(),
    batchNo: z.string().trim().max(60).optional(),
    expiryDate: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || !Number.isNaN(new Date(v).getTime()), 'Invalid expiry date')
      .transform((v) => (v ? new Date(v) : undefined)),
    unit: z.enum(MEDICINE_UNITS).default('tablet'),
    stockQty: z.number().int('Stock quantity must be an integer').min(0).default(0),
    reorderLevel: z.number().int('Reorder level must be an integer').min(0).default(10),
    mrpPaise: z.number().int('MRP must be an integer in paise').min(0),
    taxPct: z.number().min(0).max(100).default(0),
    isActive: z.boolean().default(true),
  })
  .strict();

const updateMedicineSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    genericName: z.union([z.string().trim().max(160), z.null()]).optional(),
    batchNo: z.union([z.string().trim().max(60), z.null()]).optional(),
    expiryDate: optionalDateSchema,
    unit: z.enum(MEDICINE_UNITS).optional(),
    stockQty: z.number().int().min(0).optional(),
    adjustStockDelta: z.number().int().min(-100000).max(100000).optional(),
    reorderLevel: z.number().int().min(0).optional(),
    mrpPaise: z.number().int('MRP must be an integer in paise').min(0).optional(),
    taxPct: z.number().min(0).max(100).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one field must be provided for update',
  });

const dispenseItemSchema = z
  .object({
    medicineId: objectIdString('medicine ID').optional(),
    name: z.string().trim().max(160).optional(),
    quantity: z.number().int().min(1).max(1000).default(1),
    ratePaise: z.number().int('Rate must be an integer in paise').min(0).optional(),
    discountPaise: z.number().int('Discount must be an integer in paise').min(0).default(0),
    taxPct: z.number().min(0).max(100).optional(),
  })
  .strict()
  .refine(
    (item) =>
      Boolean(item.medicineId) || (Boolean(item.name?.trim()) && item.ratePaise !== undefined),
    {
      message: 'Custom medicine lines require both name and ratePaise',
    },
  );

const createDispenseSchema = z
  .object({
    patientId: objectIdString('patient ID'),
    visitId: objectIdString('visit ID').optional(),
    doctorId: objectIdString('doctor ID').optional(),
    items: z.array(dispenseItemSchema).min(1, 'At least one medicine item is required').max(100),
    invoiceDiscountPaise: z.number().int().min(0).default(0),
    notes: z.string().trim().max(500).optional(),
    finalizeInvoice: z.boolean().default(true),
    payment: z
      .object({
        amountPaise: z.number().int('Payment amount must be an integer in paise').positive(),
        mode: z.enum(PAYMENT_MODES),
        reference: z.string().trim().max(120).optional(),
        note: z.string().trim().max(300).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const listDispensesQuerySchema = z.object({
  patientId: objectIdString('patient ID').optional(),
  dateIST: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid IST date')
    .optional(),
  status: z.enum(DISPENSE_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

const summaryQuerySchema = z.object({
  dateIST: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid IST date')
    .optional(),
});

const cancelDispenseSchema = z
  .object({
    reason: z.string().trim().min(3, 'Cancellation reason is required (min 3 characters)').max(500),
  })
  .strict();

function resolveRequestOrigin(req: Request): string | undefined {
  const originHeader = req.get('origin');
  if (originHeader && env.CLIENT_ORIGINS.includes(originHeader)) {
    return originHeader;
  }
  return env.CLIENT_ORIGINS[0];
}

export const pharmacyRouter = Router();

pharmacyRouter.use(requireAuth);

pharmacyRouter.get(
  '/medicines',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateQuery(listMedicinesQuerySchema),
  async (_req, res) => {
    const query = res.locals.query as z.infer<typeof listMedicinesQuerySchema>;
    const medicines = await listMedicines(query);
    res.json({ medicines });
  },
);

pharmacyRouter.post(
  '/medicines',
  requireRoles('admin'),
  validateBody(createMedicineSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createMedicineSchema>;
    const medicine = await createMedicine(body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.status(201).json({ medicine });
  },
);

pharmacyRouter.patch(
  '/medicines/:id',
  requireRoles('admin'),
  validateParams(idParamsSchema),
  validateBody(updateMedicineSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const body = req.body as z.infer<typeof updateMedicineSchema>;
    const medicine = await updateMedicine(id, body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ medicine });
  },
);

pharmacyRouter.delete(
  '/medicines/:id',
  requireRoles('admin'),
  validateParams(idParamsSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    await softDeleteMedicine(id, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ ok: true });
  },
);

pharmacyRouter.get(
  '/summary',
  requireRoles('receptionist', 'admin'),
  validateQuery(summaryQuerySchema),
  async (_req, res) => {
    const query = res.locals.query as z.infer<typeof summaryQuerySchema>;
    const summary = await getDispenseSummary(query.dateIST);
    res.json(summary);
  },
);

pharmacyRouter.get(
  '/patients/:patientId/prescriptions',
  requireRoles('receptionist', 'admin'),
  validateParams(patientIdParamsSchema),
  async (_req, res) => {
    const { patientId } = res.locals.params as z.infer<typeof patientIdParamsSchema>;
    const prescriptions = await getPrescriptionsForDispense(patientId);
    res.json({ prescriptions });
  },
);

pharmacyRouter.get(
  '/dispenses',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateQuery(listDispensesQuerySchema),
  async (_req, res) => {
    const query = res.locals.query as z.infer<typeof listDispensesQuerySchema>;
    const result = await listDispenses(query);
    res.json(result);
  },
);

pharmacyRouter.post(
  '/dispenses',
  requireRoles('receptionist', 'admin'),
  validateBody(createDispenseSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createDispenseSchema>;
    const result = await createMedicineDispense(
      body,
      req.auth!,
      {
        ip: req.ip ?? 'unknown',
        userAgent: req.get('user-agent'),
      },
      resolveRequestOrigin(req),
    );
    res.status(201).json(result);
  },
);

pharmacyRouter.post(
  '/dispenses/:id/cancel',
  requireRoles('receptionist', 'admin'),
  validateParams(idParamsSchema),
  validateBody(cancelDispenseSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const body = req.body as z.infer<typeof cancelDispenseSchema>;
    const dispense = await cancelMedicineDispense(id, body.reason, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ dispense });
  },
);
