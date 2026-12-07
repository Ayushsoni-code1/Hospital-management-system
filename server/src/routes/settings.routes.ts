import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { recordAudit } from '../services/audit.service.js';
import { ensureDefaultClinicSettings } from '../services/seed.service.js';
import { createSignedReadUrl } from '../services/storage.service.js';
import { NotImplementedError } from '../utils/errors.js';

const updateSettingsSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    address: z.string().trim().max(400).optional(),
    phone: z.string().trim().max(20).optional(),
    registrationNo: z.string().trim().max(80).optional(),
    gstin: z.string().trim().max(20).optional(),
    invoicePrefix: z
      .string()
      .trim()
      .min(1)
      .max(16)
      .regex(/^[A-Za-z0-9-]+$/, 'Prefix may only contain letters, digits, and hyphens')
      .optional(),
    receiptPrefix: z
      .string()
      .trim()
      .min(1)
      .max(16)
      .regex(/^[A-Za-z0-9-]+$/, 'Prefix may only contain letters, digits, and hyphens')
      .optional(),
    singleConsultationPerDoctor: z.boolean().optional(),
    showcasePublic: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

function serializeSettings(
  settings: Awaited<ReturnType<typeof ensureDefaultClinicSettings>>['settings'],
) {
  return {
    id: settings.id,
    name: settings.name,
    address: settings.address,
    phone: settings.phone,
    registrationNo: settings.registrationNo,
    gstin: settings.gstin ?? '',
    invoicePrefix: settings.invoicePrefix,
    receiptPrefix: settings.receiptPrefix,
    singleConsultationPerDoctor: settings.singleConsultationPerDoctor,
    showcasePublic: settings.showcasePublic,
    logoUrl: settings.logoKey ? createSignedReadUrl(settings.logoKey) : null,
    stampUrl: settings.stampKey ? createSignedReadUrl(settings.stampKey) : null,
    updatedAt: settings.updatedAt,
  };
}

export const settingsRouter = Router();

settingsRouter.get('/public', async (_req, res) => {
  const { settings } = await ensureDefaultClinicSettings();
  res.json({
    name: settings.name,
    logoUrl: settings.logoKey ? createSignedReadUrl(settings.logoKey) : null,
    showcasePublic: settings.showcasePublic,
  });
});

settingsRouter.use(requireAuth);

settingsRouter.get('/', requireRoles('receptionist', 'doctor', 'admin'), async (_req, res) => {
  const { settings } = await ensureDefaultClinicSettings();
  res.json({ settings: serializeSettings(settings) });
});

settingsRouter.patch(
  '/',
  requireRoles('admin'),
  validateBody(updateSettingsSchema),
  async (req, res) => {
    const updates = req.body as z.infer<typeof updateSettingsSchema>;
    const { settings } = await ensureDefaultClinicSettings();

    const changedFields: string[] = [];
    for (const [key, value] of Object.entries(updates)) {
      if (value !== undefined) {
        (settings as unknown as Record<string, unknown>)[key] = value;
        changedFields.push(key);
      }
    }

    await settings.save();

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'settings.update',
      entity: 'ClinicSettings',
      entityId: settings.id,
      diff: { changedFields },
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    res.json({ settings: serializeSettings(settings) });
  },
);

settingsRouter.post('/logo', requireRoles('admin'), (_req, _res) => {
  throw new NotImplementedError('Clinic logo upload will be implemented in Phase 8');
});

settingsRouter.post('/stamp', requireRoles('admin'), (_req, _res) => {
  throw new NotImplementedError('Clinic stamp upload will be implemented in Phase 8');
});
