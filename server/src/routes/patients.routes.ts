import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { withTransaction } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRoles } from '../middleware/authorize.js';
import { uploadSingleFile } from '../middleware/upload.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  BLOOD_GROUPS,
  ID_PROOF_TYPES,
  PATIENT_GENDERS,
  Patient,
  PRESCRIBED_BY_OPTIONS,
} from '../models/Patient.js';
import { markSoftDeleted } from '../models/plugins/softDelete.js';
import { User } from '../models/User.js';
import { recordAudit } from '../services/audit.service.js';
import {
  findPotentialDuplicates,
  generateNextUhid,
  getPatientAttachments,
  getPatientSummary,
  searchPatients,
  serializePatient,
} from '../services/patient.service.js';
import { createSignedReadUrl, saveUploadedBuffer } from '../services/storage.service.js';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors.js';
import { getISTDateKey } from '../utils/time.js';

const objectIdParamSchema = z.object({
  id: z.string().refine((val) => mongoose.Types.ObjectId.isValid(val), 'Invalid patient ID'),
});

const mobileRegex = /^\+91\d{10}$/;

const optionalTrimmedString = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v === '' ? undefined : v));

const optionalMobileSchema = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v === '' ? undefined : v))
  .refine((v) => v === undefined || mobileRegex.test(v), {
    message: 'Mobile must be +91 followed by 10 digits',
  });

const optionalEmailSchema = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v === '' ? undefined : v))
  .refine((v) => v === undefined || z.string().email().max(254).safeParse(v).success, {
    message: 'Please enter a valid email address',
  });

const optionalPinSchema = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v === '' ? undefined : v))
  .refine((v) => v === undefined || /^\d{6}$/.test(v), {
    message: 'PIN code must be 6 digits',
  });

const optionalDobSchema = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v === '' ? undefined : v))
  .refine(
    (v) => {
      if (v === undefined) return true;
      const d = new Date(v);
      return !Number.isNaN(d.getTime()) && getISTDateKey(d) <= getISTDateKey(new Date());
    },
    { message: 'Date of birth must be a valid past date' },
  )
  .transform((v) => (v ? new Date(v) : undefined));

const clearableTrimmedString = (max: number) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === '' || v === null ? null : v));

const clearableMobileSchema = z
  .union([z.string().trim(), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === '' || v === null ? null : v))
  .refine((v) => v === undefined || v === null || mobileRegex.test(v), {
    message: 'Mobile must be +91 followed by 10 digits',
  });

const clearableEmailSchema = z
  .union([z.string().trim(), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === '' || v === null ? null : v))
  .refine(
    (v) => v === undefined || v === null || z.string().email().max(254).safeParse(v).success,
    {
      message: 'Please enter a valid email address',
    },
  );

const clearablePinSchema = z
  .union([z.string().trim(), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === '' || v === null ? null : v))
  .refine((v) => v === undefined || v === null || /^\d{6}$/.test(v), {
    message: 'PIN code must be 6 digits',
  });

const clearableDobSchema = z
  .union([z.string().trim(), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === '' || v === null ? null : v))
  .refine(
    (v) => {
      if (v === undefined || v === null) return true;
      const d = new Date(v);
      return !Number.isNaN(d.getTime()) && getISTDateKey(d) <= getISTDateKey(new Date());
    },
    { message: 'Date of birth must be a valid past date' },
  )
  .transform((v) => (v === undefined ? undefined : v === null ? null : new Date(v)));

const addressInputSchema = z
  .object({
    line: optionalTrimmedString(240),
    city: optionalTrimmedString(80),
    pin: optionalPinSchema,
  })
  .strict()
  .optional();

const emergencyContactInputSchema = z
  .object({
    name: optionalTrimmedString(120),
    relation: optionalTrimmedString(60),
    mobile: optionalMobileSchema,
  })
  .strict()
  .optional();

const idProofInputSchema = z
  .object({
    type: z.enum(ID_PROOF_TYPES),
    last4: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{4}$/, 'ID proof must store only the last 4 characters'),
  })
  .strict()
  .optional();

const otherMedicationInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Medication name is required').max(160),
    dose: optionalTrimmedString(120),
    prescribedBy: z.enum(PRESCRIBED_BY_OPTIONS).default('other_doctor'),
    since: optionalTrimmedString(80),
    active: z.boolean().default(true),
  })
  .strict();

const otherTreatmentInputSchema = z
  .object({
    description: z.string().trim().min(1, 'Treatment description is required').max(240),
    provider: optionalTrimmedString(160),
    prescribedBy: z.enum(PRESCRIBED_BY_OPTIONS).default('other_doctor'),
    since: optionalTrimmedString(80),
    active: z.boolean().default(true),
  })
  .strict();

const createPatientSchema = z
  .object({
    name: z.string().trim().min(2, 'Full name is required').max(160),
    gender: z.enum(PATIENT_GENDERS),
    dob: optionalDobSchema,
    ageYears: z.preprocess(
      (v) => (v === '' || v === null || v === undefined ? undefined : Number(v)),
      z.number().int().min(0).max(130).optional(),
    ),
    mobile: z.string().trim().regex(mobileRegex, 'Mobile must be +91 followed by 10 digits'),
    altMobile: optionalMobileSchema,
    email: optionalEmailSchema,
    address: addressInputSchema,
    bloodGroup: z
      .union([z.enum(BLOOD_GROUPS), z.literal('')])
      .optional()
      .transform((v) => (v === '' ? undefined : v)),
    emergencyContact: emergencyContactInputSchema,
    referredBy: optionalTrimmedString(160),
    idProof: idProofInputSchema,
    allergies: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
    chronicConditions: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
    otherMedications: z.array(otherMedicationInputSchema).max(50).default([]),
    otherTreatments: z.array(otherTreatmentInputSchema).max(50).default([]),
    initialChiefComplaint: optionalTrimmedString(400),
    consentGiven: z.literal(true, {
      error: 'Patient consent is required for treatment and data use',
    }),
    confirmDuplicate: z.boolean().default(false),
  })
  .strict()
  .refine((data) => data.dob !== undefined || data.ageYears !== undefined, {
    message: 'Either date of birth or age in years is required',
    path: ['dob'],
  });

const clearableAddressInputSchema = z
  .union([
    z
      .object({
        line: clearableTrimmedString(240),
        city: clearableTrimmedString(80),
        pin: clearablePinSchema,
      })
      .strict(),
    z.null(),
  ])
  .optional();

const clearableEmergencyContactInputSchema = z
  .union([
    z
      .object({
        name: clearableTrimmedString(120),
        relation: clearableTrimmedString(60),
        mobile: clearableMobileSchema,
      })
      .strict(),
    z.null(),
  ])
  .optional();

const updatePatientSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    gender: z.enum(PATIENT_GENDERS).optional(),
    dob: clearableDobSchema,
    ageYears: z.preprocess(
      (v) => (v === undefined ? undefined : v === '' || v === null ? null : Number(v)),
      z.union([z.number().int().min(0).max(130), z.null()]).optional(),
    ),
    mobile: z
      .string()
      .trim()
      .regex(mobileRegex, 'Mobile must be +91 followed by 10 digits')
      .optional(),
    altMobile: clearableMobileSchema,
    email: clearableEmailSchema,
    address: clearableAddressInputSchema,
    bloodGroup: z
      .union([z.enum(BLOOD_GROUPS), z.literal(''), z.null()])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === '' || v === null ? null : v)),
    emergencyContact: clearableEmergencyContactInputSchema,
    referredBy: clearableTrimmedString(160),
    idProof: z.union([idProofInputSchema, z.null()]).optional(),
    allergies: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    chronicConditions: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    initialChiefComplaint: clearableTrimmedString(400),
  })
  .strict()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one field must be provided for update',
  });

const duplicateCheckSchema = z
  .object({
    mobile: z.string().trim().regex(mobileRegex, 'Mobile must be +91 followed by 10 digits'),
    name: z.string().trim().min(1).max(160),
    dob: optionalDobSchema,
  })
  .strict();

const searchQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const otherTreatmentsPatchSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('add_medication'),
      item: otherMedicationInputSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('update_medication'),
      itemId: z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), 'Invalid medication ID'),
      item: z
        .object({
          name: z.string().trim().min(1).max(160).optional(),
          dose: clearableTrimmedString(120),
          prescribedBy: z.enum(PRESCRIBED_BY_OPTIONS).optional(),
          since: clearableTrimmedString(80),
          active: z.boolean().optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('remove_medication'),
      itemId: z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), 'Invalid medication ID'),
    })
    .strict(),
  z
    .object({
      action: z.literal('add_treatment'),
      item: otherTreatmentInputSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('update_treatment'),
      itemId: z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), 'Invalid treatment ID'),
      item: z
        .object({
          description: z.string().trim().min(1).max(240).optional(),
          provider: clearableTrimmedString(160),
          prescribedBy: z.enum(PRESCRIBED_BY_OPTIONS).optional(),
          since: clearableTrimmedString(80),
          active: z.boolean().optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('remove_treatment'),
      itemId: z.string().refine((v) => mongoose.Types.ObjectId.isValid(v), 'Invalid treatment ID'),
    })
    .strict(),
]);

export const patientsRouter = Router();

patientsRouter.use(requireAuth);

patientsRouter.get(
  '/',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateQuery(searchQuerySchema),
  async (_req, res) => {
    const query = res.locals.query as z.infer<typeof searchQuerySchema>;
    const result = await searchPatients(query);
    res.json(result);
  },
);

patientsRouter.post(
  '/check-duplicates',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateBody(duplicateCheckSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof duplicateCheckSchema>;
    const matches = await findPotentialDuplicates(body);
    res.json({ matches });
  },
);

patientsRouter.post(
  '/',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateBody(createPatientSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createPatientSchema>;

    if (!body.confirmDuplicate) {
      const matches = await findPotentialDuplicates({
        mobile: body.mobile,
        name: body.name,
        dob: body.dob,
      });
      if (matches.length > 0) {
        throw new ConflictError(
          'A matching patient record already exists. Open existing or confirm registering as a new person.',
          { matches },
          'POTENTIAL_DUPLICATE',
        );
      }
    }

    const staffUser = await User.findById(req.auth!.id).select('name');
    if (!staffUser) {
      throw new NotFoundError('Staff account not found');
    }

    const now = new Date();
    const patient = await withTransaction(async (session) => {
      const uhid = await generateNextUhid(session);
      const created = await Patient.create(
        [
          {
            uhid,
            name: body.name,
            gender: body.gender,
            dob: body.dob,
            ageYears: body.ageYears,
            mobile: body.mobile,
            altMobile: body.altMobile,
            email: body.email,
            address: body.address,
            bloodGroup: body.bloodGroup,
            emergencyContact: body.emergencyContact,
            referredBy: body.referredBy,
            idProof: body.idProof,
            allergies: body.allergies,
            chronicConditions: body.chronicConditions,
            otherMedications: body.otherMedications.map((m) => ({
              name: m.name,
              dose: m.dose,
              prescribedBy: m.prescribedBy,
              since: m.since,
              active: m.active,
              updatedBy: staffUser._id,
              updatedAt: now,
            })),
            otherTreatments: body.otherTreatments.map((tr) => ({
              description: tr.description,
              provider: tr.provider,
              prescribedBy: tr.prescribedBy,
              since: tr.since,
              active: tr.active,
              updatedBy: staffUser._id,
              updatedAt: now,
            })),
            initialChiefComplaint: body.initialChiefComplaint,
            consent: {
              given: true,
              givenAt: now,
              recordedBy: staffUser.name,
              recordedById: staffUser._id,
            },
          },
        ],
        { session },
      );
      return created[0]!;
    });

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'patient.create',
      entity: 'Patient',
      entityId: patient.id,
      diff: { uhid: patient.uhid },
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    res.status(201).json({ patient: serializePatient(patient) });
  },
);

patientsRouter.get(
  '/:id',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(objectIdParamSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof objectIdParamSchema>;
    const patient = await Patient.findById(id);
    if (!patient) {
      throw new NotFoundError('Patient not found');
    }

    const [summary, attachments] = await Promise.all([
      getPatientSummary(patient._id),
      getPatientAttachments(patient._id),
    ]);

    if (req.auth!.roles.includes('doctor') || req.auth!.roles.includes('admin')) {
      await recordAudit({
        actorId: req.auth!.id,
        actorRoles: req.auth!.roles,
        action: 'patient.open',
        entity: 'Patient',
        entityId: patient.id,
        diff: { uhid: patient.uhid },
        ip: req.ip ?? 'unknown',
        userAgent: req.get('user-agent'),
      });
    }

    res.json({
      patient: serializePatient(patient),
      summary,
      attachments,
    });
  },
);

patientsRouter.patch(
  '/:id',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(objectIdParamSchema),
  validateBody(updatePatientSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof objectIdParamSchema>;
    const body = req.body as z.infer<typeof updatePatientSchema>;

    const patient = await Patient.findById(id);
    if (!patient) {
      throw new NotFoundError('Patient not found');
    }

    const changedFields: string[] = [];
    const assignField = <K extends keyof typeof body>(key: K) => {
      const value = body[key];
      if (value === undefined) return;
      if (value === null) {
        patient.set(String(key), undefined);
      } else {
        patient.set(String(key), value);
      }
      changedFields.push(String(key));
    };

    assignField('name');
    assignField('gender');
    assignField('dob');
    assignField('ageYears');
    assignField('mobile');
    assignField('altMobile');
    assignField('email');
    if (body.address !== undefined) {
      if (body.address === null) {
        patient.set('address', undefined);
      } else {
        const nextAddress = {
          line:
            body.address.line === undefined
              ? patient.address?.line
              : (body.address.line ?? undefined),
          city:
            body.address.city === undefined
              ? patient.address?.city
              : (body.address.city ?? undefined),
          pin:
            body.address.pin === undefined ? patient.address?.pin : (body.address.pin ?? undefined),
        };
        if (!nextAddress.line && !nextAddress.city && !nextAddress.pin) {
          patient.set('address', undefined);
        } else {
          patient.set('address', nextAddress);
        }
      }
      changedFields.push('address');
    }
    assignField('bloodGroup');
    if (body.emergencyContact !== undefined) {
      if (body.emergencyContact === null) {
        patient.set('emergencyContact', undefined);
      } else {
        const nextEc = {
          name:
            body.emergencyContact.name === undefined
              ? patient.emergencyContact?.name
              : (body.emergencyContact.name ?? undefined),
          relation:
            body.emergencyContact.relation === undefined
              ? patient.emergencyContact?.relation
              : (body.emergencyContact.relation ?? undefined),
          mobile:
            body.emergencyContact.mobile === undefined
              ? patient.emergencyContact?.mobile
              : (body.emergencyContact.mobile ?? undefined),
        };
        if (!nextEc.name && !nextEc.relation && !nextEc.mobile) {
          patient.set('emergencyContact', undefined);
        } else {
          patient.set('emergencyContact', nextEc);
        }
      }
      changedFields.push('emergencyContact');
    }
    assignField('referredBy');
    assignField('idProof');
    assignField('allergies');
    assignField('chronicConditions');
    assignField('initialChiefComplaint');

    await patient.save();

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'patient.update',
      entity: 'Patient',
      entityId: patient.id,
      diff: { changedFields },
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    res.json({ patient: serializePatient(patient) });
  },
);

patientsRouter.patch(
  '/:id/other-treatments',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(objectIdParamSchema),
  validateBody(otherTreatmentsPatchSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof objectIdParamSchema>;
    const body = req.body as z.infer<typeof otherTreatmentsPatchSchema>;

    const patient = await Patient.findById(id);
    if (!patient) {
      throw new NotFoundError('Patient not found');
    }

    const actorObjectId = new mongoose.Types.ObjectId(req.auth!.id);
    const now = new Date();

    switch (body.action) {
      case 'add_medication': {
        patient.otherMedications.push({
          _id: new mongoose.Types.ObjectId(),
          name: body.item.name,
          dose: body.item.dose,
          prescribedBy: body.item.prescribedBy,
          since: body.item.since,
          active: body.item.active,
          updatedBy: actorObjectId,
          updatedAt: now,
        });
        break;
      }
      case 'update_medication': {
        const target = patient.otherMedications.find((m) => String(m._id) === body.itemId);
        if (!target) {
          throw new NotFoundError('Medication entry not found');
        }
        if (body.item.name !== undefined) target.name = body.item.name;
        if (body.item.dose !== undefined) target.dose = body.item.dose ?? undefined;
        if (body.item.prescribedBy !== undefined) target.prescribedBy = body.item.prescribedBy;
        if (body.item.since !== undefined) target.since = body.item.since ?? undefined;
        if (body.item.active !== undefined) target.active = body.item.active;
        target.updatedBy = actorObjectId;
        target.updatedAt = now;
        break;
      }
      case 'remove_medication': {
        const before = patient.otherMedications.length;
        patient.otherMedications = patient.otherMedications.filter(
          (m) => String(m._id) !== body.itemId,
        );
        if (patient.otherMedications.length === before) {
          throw new NotFoundError('Medication entry not found');
        }
        break;
      }
      case 'add_treatment': {
        patient.otherTreatments.push({
          _id: new mongoose.Types.ObjectId(),
          description: body.item.description,
          provider: body.item.provider,
          prescribedBy: body.item.prescribedBy,
          since: body.item.since,
          active: body.item.active,
          updatedBy: actorObjectId,
          updatedAt: now,
        });
        break;
      }
      case 'update_treatment': {
        const target = patient.otherTreatments.find((tr) => String(tr._id) === body.itemId);
        if (!target) {
          throw new NotFoundError('Treatment entry not found');
        }
        if (body.item.description !== undefined) target.description = body.item.description;
        if (body.item.provider !== undefined) target.provider = body.item.provider ?? undefined;
        if (body.item.prescribedBy !== undefined) target.prescribedBy = body.item.prescribedBy;
        if (body.item.since !== undefined) target.since = body.item.since ?? undefined;
        if (body.item.active !== undefined) target.active = body.item.active;
        target.updatedBy = actorObjectId;
        target.updatedAt = now;
        break;
      }
      case 'remove_treatment': {
        const before = patient.otherTreatments.length;
        patient.otherTreatments = patient.otherTreatments.filter(
          (tr) => String(tr._id) !== body.itemId,
        );
        if (patient.otherTreatments.length === before) {
          throw new NotFoundError('Treatment entry not found');
        }
        break;
      }
    }

    await patient.save();

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'patient.other_treatments_update',
      entity: 'Patient',
      entityId: patient.id,
      diff: { operation: body.action },
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    res.json({ patient: serializePatient(patient) });
  },
);

patientsRouter.post(
  '/:id/photo',
  requireRoles('receptionist', 'doctor', 'admin'),
  validateParams(objectIdParamSchema),
  uploadSingleFile,
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof objectIdParamSchema>;
    if (!req.file) {
      throw new BadRequestError('Photo file is required');
    }

    const patient = await Patient.findById(id);
    if (!patient) {
      throw new NotFoundError('Patient not found');
    }

    const saved = await saveUploadedBuffer(req.file.buffer, req.file.mimetype, {
      strictImageValidation: true,
      allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
    });

    patient.photoKey = saved.storageKey;
    await patient.save();

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'patient.photo_upload',
      entity: 'Patient',
      entityId: patient.id,
      diff: { mime: saved.mime, size: saved.size },
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    res.status(201).json({
      photoUrl: createSignedReadUrl(saved.storageKey, 300),
      patient: serializePatient(patient),
    });
  },
);

patientsRouter.delete(
  '/:id',
  requireRoles('admin'),
  validateParams(objectIdParamSchema),
  async (req, res) => {
    const { id } = res.locals.params as z.infer<typeof objectIdParamSchema>;
    const patient = await Patient.findById(id);
    if (!patient) {
      throw new NotFoundError('Patient not found');
    }

    await markSoftDeleted(patient, req.auth!.id);

    await recordAudit({
      actorId: req.auth!.id,
      actorRoles: req.auth!.roles,
      action: 'patient.soft_delete',
      entity: 'Patient',
      entityId: patient.id,
      diff: { uhid: patient.uhid },
      ip: req.ip ?? 'unknown',
      userAgent: req.get('user-agent'),
    });

    res.json({ ok: true });
  },
);
