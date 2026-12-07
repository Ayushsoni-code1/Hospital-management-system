import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateQuery } from '../middleware/validate.js';
import { listAuditLogs } from '../services/audit.service.js';

const auditQuerySchema = z.object({
  entity: z.string().trim().max(80).optional(),
  action: z.string().trim().max(80).optional(),
  actorId: z
    .string()
    .trim()
    .refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid actorId')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const auditRouter = Router();

auditRouter.use(requireAuth, requireRoles('admin'));

auditRouter.get('/', validateQuery(auditQuerySchema), async (_req, res) => {
  const query = res.locals.query as z.infer<typeof auditQuerySchema>;
  const result = await listAuditLogs(query);
  res.json(result);
});
