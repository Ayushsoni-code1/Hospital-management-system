import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateQuery } from '../middleware/validate.js';
import {
  getDailyCollectionReport,
  getDuesReport,
  getPatientCountsReport,
} from '../services/reports.service.js';

const dateRangeQuerySchema = z.object({
  from: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'from must be YYYY-MM-DD')
    .optional(),
  to: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'to must be YYYY-MM-DD')
    .optional(),
});

export const reportsRouter = Router();

reportsRouter.use(requireAuth, requireRoles('admin'));

reportsRouter.get('/daily-collection', validateQuery(dateRangeQuerySchema), async (_req, res) => {
  const query = res.locals.query as z.infer<typeof dateRangeQuerySchema>;
  const report = await getDailyCollectionReport(query);
  res.json(report);
});

reportsRouter.get('/dues', async (_req, res) => {
  const report = await getDuesReport();
  res.json(report);
});

reportsRouter.get('/patient-counts', validateQuery(dateRangeQuerySchema), async (_req, res) => {
  const query = res.locals.query as z.infer<typeof dateRangeQuerySchema>;
  const report = await getPatientCountsReport(query);
  res.json(report);
});
