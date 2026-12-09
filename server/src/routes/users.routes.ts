import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { ROLES } from '../config/roles.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { uploadSingleFile } from '../middleware/upload.js';
import { validateBody, validateParams } from '../middleware/validate.js';
import { markSoftDeleted } from '../models/plugins/softDelete.js';
import { User } from '../models/User.js';
import { recordAudit } from '../services/audit.service.js';
import {
  hashPassword,
  revokeAllUserSessions,
  serializeUserForClient,
} from '../services/auth.service.js';
import { saveUploadedBuffer } from '../services/storage.service.js';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors.js';

const SIGNATURE_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const objectIdSchema = z.object({
  id: z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid user ID'),
});

const doctorProfileInputSchema = z
  .object({
    speciality: z.string().trim().max(120).optional(),
    registrationNo: z.string().trim().max(80).optional(),
    allowSignatureOnBills: z.boolean().optional(),
  })
  .strict();

const createUserSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(254),
    mobile: z
      .string()
      .trim()
      .regex(/^\+91\d{10}$/, 'Mobile must be +91 followed by 10 digits'),
    password: z.string().min(8, 'Password must be at least 8 characters').max(200),
    roles: z.array(z.enum(ROLES)).min(1, 'At least one role is required'),
    doctorProfile: doctorProfileInputSchema.optional(),
  })
  .strict();

const updateUserSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    mobile: z
      .string()
      .trim()
      .regex(/^\+91\d{10}$/, 'Mobile must be +91 followed by 10 digits')
      .optional(),
    roles: z.array(z.enum(ROLES)).min(1).optional(),
    doctorProfile: doctorProfileInputSchema.optional(),
    isActive: z.boolean().optional(),
    unlock: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

const updateOwnSignaturePrefSchema = z
  .object({
    allowSignatureOnBills: z.boolean(),
  })
  .strict();

export const usersRouter = Router();

usersRouter.use(requireAuth);

usersRouter.get('/doctors', requireRoles('receptionist', 'doctor', 'admin'), async (_req, res) => {
  const doctors = await User.find({ roles: 'doctor', isActive: true })
    .select('name roles doctorProfile')
    .sort({ name: 1 });

  res.json({
    doctors: doctors.map((doc) => ({
      id: doc.id,
      name: doc.name,
      roles: doc.roles,
      doctorProfile: {
        speciality: doc.doctorProfile?.speciality ?? '',
        registrationNo: doc.doctorProfile?.registrationNo ?? '',
        allowSignatureOnBills: doc.doctorProfile?.allowSignatureOnBills ?? false,
        hasSignature: Boolean(doc.doctorProfile?.signatureKey),
      },
    })),
  });
});

usersRouter.post('/me/signature', requireRoles('doctor'), uploadSingleFile, async (req, res) => {
  if (!req.file) {
    throw new BadRequestError('Signature image file is required');
  }

  const user = await User.findById(req.auth!.id);
  if (!user) {
    throw new NotFoundError('User not found');
  }

  const saved = await saveUploadedBuffer(req.file.buffer, req.file.mimetype, {
    strictImageValidation: true,
    allowedMimes: SIGNATURE_IMAGE_MIMES,
  });

  user.doctorProfile = {
    speciality: user.doctorProfile?.speciality,
    registrationNo: user.doctorProfile?.registrationNo,
    signatureKey: saved.storageKey,
    allowSignatureOnBills: user.doctorProfile?.allowSignatureOnBills ?? false,
  };
  await user.save();

  await recordAudit({
    actorId: req.auth!.id,
    actorRoles: req.auth!.roles,
    action: 'user.signature_upload',
    entity: 'User',
    entityId: user.id,
    diff: { mime: saved.mime, size: saved.size },
    ip: req.ip ?? 'unknown',
    userAgent: req.get('user-agent'),
  });

  res.json({ user: serializeUserForClient(user) });
});

usersRouter.patch(
  '/me/signature',
  requireRoles('doctor'),
  validateBody(updateOwnSignaturePrefSchema),
  async (req, res) => {
    const { allowSignatureOnBills } = req.body as z.infer<typeof updateOwnSignaturePrefSchema>;
    const user = await User.findById(req.auth!.id);
    if (!user) {
      throw new NotFoundError('User not found');
    }

    user.doctorProfile = {
      speciality: user.doctorProfile?.speciality,
      registrationNo: user.doctorProfile?.registrationNo,
      signatureKey: user.doctorProfile?.signatureKey,
      allowSignatureOnBills,
    };
    await user.save();

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'user.signature_preference_update',
      entity: 'User',
      entityId: user.id,
      diff: { allowSignatureOnBills },
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    res.json({ user: serializeUserForClient(user) });
  },
);

usersRouter.get('/', requireRoles('admin'), async (_req, res) => {
  const users = await User.find({}).sort({ createdAt: -1 });
  res.json({ users: users.map(serializeUserForClient) });
});

usersRouter.post('/', requireRoles('admin'), validateBody(createUserSchema), async (req, res) => {
  const body = req.body as z.infer<typeof createUserSchema>;
  const email = body.email.toLowerCase();

  const existing = await User.findOne({ email });
  if (existing) {
    throw new ConflictError('A user with this email already exists');
  }

  const passwordHash = await hashPassword(body.password);
  const uniqueRoles = Array.from(new Set(body.roles));

  const user = await User.create({
    name: body.name,
    email,
    mobile: body.mobile,
    passwordHash,
    roles: uniqueRoles,
    doctorProfile: uniqueRoles.includes('doctor')
      ? {
          speciality: body.doctorProfile?.speciality ?? '',
          registrationNo: body.doctorProfile?.registrationNo ?? '',
          allowSignatureOnBills: body.doctorProfile?.allowSignatureOnBills ?? false,
        }
      : undefined,
    isActive: true,
  });

  await recordAudit({
    actorId: req.auth!.id,
    actorRoles: req.auth!.roles,
    action: 'user.create',
    entity: 'User',
    entityId: user.id,
    diff: { roles: user.roles },
    ip: req.ip ?? 'unknown',
    userAgent: req.get('user-agent'),
  });

  res.status(201).json({ user: serializeUserForClient(user) });
});

usersRouter.patch(
  '/:id',
  requireRoles('admin'),
  validateParams(objectIdSchema),
  validateBody(updateUserSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof objectIdSchema>;
    const body = req.body as z.infer<typeof updateUserSchema>;

    const user = await User.findById(id);
    if (!user) {
      throw new NotFoundError('User not found');
    }

    const changedFields: string[] = [];
    if (body.name !== undefined) {
      user.name = body.name;
      changedFields.push('name');
    }
    if (body.mobile !== undefined) {
      user.mobile = body.mobile;
      changedFields.push('mobile');
    }
    if (body.roles !== undefined) {
      user.roles = Array.from(new Set(body.roles));
      changedFields.push('roles');
    }
    if (body.doctorProfile !== undefined) {
      user.doctorProfile = {
        speciality: body.doctorProfile.speciality ?? user.doctorProfile?.speciality,
        registrationNo: body.doctorProfile.registrationNo ?? user.doctorProfile?.registrationNo,
        signatureKey: user.doctorProfile?.signatureKey,
        allowSignatureOnBills:
          body.doctorProfile.allowSignatureOnBills ??
          user.doctorProfile?.allowSignatureOnBills ??
          false,
      };
      changedFields.push('doctorProfile');
    }
    if (body.isActive !== undefined) {
      if (user.id === req.auth!.id && !body.isActive) {
        throw new BadRequestError('Administrators cannot deactivate their own active account');
      }
      user.isActive = body.isActive;
      changedFields.push('isActive');
      if (!body.isActive) {
        await revokeAllUserSessions(user.id);
      }
    }
    if (body.unlock) {
      user.failedLoginAttempts = 0;
      user.lockedUntil = undefined;
      changedFields.push('unlock');
    }

    await user.save();

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'user.update',
      entity: 'User',
      entityId: user.id,
      diff: { changedFields },
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    res.json({ user: serializeUserForClient(user) });
  },
);

usersRouter.delete(
  '/:id',
  requireRoles('admin'),
  validateParams(objectIdSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof objectIdSchema>;
    if (id === req.auth!.id) {
      throw new BadRequestError(
        'Cannot delete your own administrator account',
        undefined,
        'CANNOT_DELETE_SELF',
      );
    }

    const user = await User.findById(id);
    if (!user) {
      throw new NotFoundError('User not found');
    }

    user.isActive = false;
    await markSoftDeleted(user, req.auth!.id);
    await revokeAllUserSessions(user.id);

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'user.soft_delete',
      entity: 'User',
      entityId: user.id,
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    res.json({ ok: true });
  },
);
