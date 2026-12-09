import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  createService,
  listServices,
  softDeleteService,
  updateService,
} from '../services/serviceCatalog.service.js';

const idParamsSchema = z.object({
  id: z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid service ID'),
});

const listServicesQuerySchema = z.object({
  activeOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

const createServiceSchema = z
  .object({
    name: z.string().trim().min(1, 'Service name is required').max(160),
    category: z.string().trim().max(80).optional(),
    defaultPricePaise: z.number().int('Price must be an integer in paise').min(0),
    taxPct: z.number().min(0).max(100).default(0),
    isActive: z.boolean().default(true),
  })
  .strict();

const updateServiceSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    category: z.string().trim().max(80).optional(),
    defaultPricePaise: z.number().int('Price must be an integer in paise').min(0).optional(),
    taxPct: z.number().min(0).max(100).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one field must be provided for update',
  });

export const servicesRouter = Router();

servicesRouter.use(requireAuth);

servicesRouter.get(
  '/',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateQuery(listServicesQuerySchema),
  async (_req, res) => {
    const query = res.locals.query as z.infer<typeof listServicesQuerySchema>;
    const services = await listServices({ activeOnly: query.activeOnly });
    res.json({ services });
  },
);

servicesRouter.post(
  '/',
  requireRoles('admin'),
  validateBody(createServiceSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createServiceSchema>;
    const service = await createService(body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.status(201).json({ service });
  },
);

servicesRouter.patch(
  '/:id',
  requireRoles('admin'),
  validateParams(idParamsSchema),
  validateBody(updateServiceSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    const body = req.body as z.infer<typeof updateServiceSchema>;
    const service = await updateService(id, body, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ service });
  },
);

servicesRouter.delete(
  '/:id',
  requireRoles('admin'),
  validateParams(idParamsSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof idParamsSchema>;
    await softDeleteService(id, req.auth!, {
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });
    res.json({ ok: true });
  },
);
