import mongoose from 'mongoose';
import type { AuthPrincipal } from '../config/roles.js';
import { Patient } from '../models/Patient.js';
import {
  TreatmentPlan,
  type TreatmentPlanDocument,
  type TreatmentPlanStatus,
} from '../models/TreatmentPlan.js';
import { User } from '../models/User.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { recordAudit } from './audit.service.js';

export interface SerializedTreatmentPlan {
  id: string;
  patientId: string;
  doctorId: string;
  doctorName: string;
  title: string;
  description: string;
  estimatedTotalPaise: number;
  status: TreatmentPlanStatus;
  createdAt: string;
  updatedAt: string;
}

function serializeTreatmentPlan(
  plan: TreatmentPlanDocument,
  doctorName: string,
): SerializedTreatmentPlan {
  return {
    id: plan.id,
    patientId: String(plan.patientId),
    doctorId: String(plan.doctorId),
    doctorName,
    title: plan.title,
    description: plan.description ?? '',
    estimatedTotalPaise: plan.estimatedTotalPaise,
    status: plan.status,
    createdAt: plan.createdAt.toISOString(),
    updatedAt: plan.updatedAt.toISOString(),
  };
}

export async function listTreatmentPlansByPatient(
  patientId: string,
): Promise<SerializedTreatmentPlan[]> {
  const patient = await Patient.findById(patientId).select('_id');
  if (!patient) {
    throw new NotFoundError('Patient not found');
  }

  const plans = await TreatmentPlan.find({ patientId: patient._id }).sort({ createdAt: -1 });
  if (plans.length === 0) {
    return [];
  }

  const doctorIds = Array.from(new Set(plans.map((p) => String(p.doctorId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const doctors = await User.find({ _id: { $in: doctorIds } })
    .setOptions({ includeDeleted: true })
    .select('name');
  const doctorMap = new Map(doctors.map((d) => [d.id, d.name]));

  return plans.map((p) =>
    serializeTreatmentPlan(p, doctorMap.get(String(p.doctorId)) ?? 'Clinic Doctor'),
  );
}

export async function createTreatmentPlan(
  input: {
    patientId: string;
    doctorId?: string;
    title: string;
    description?: string;
    estimatedTotalPaise: number;
    status: TreatmentPlanStatus;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedTreatmentPlan> {
  const patient = await Patient.findById(input.patientId).select('_id');
  if (!patient) {
    throw new NotFoundError('Patient not found');
  }

  const targetDoctorId =
    actor.roles.includes('admin') && input.doctorId ? input.doctorId : actor.id;
  if (!actor.roles.includes('admin') && input.doctorId && input.doctorId !== actor.id) {
    throw new ForbiddenError('Doctors can only create treatment plans under their own name');
  }
  if (!actor.roles.includes('doctor') && !input.doctorId) {
    throw new BadRequestError('doctorId is required when creating a treatment plan as admin');
  }

  const doctor = await User.findById(targetDoctorId).select('_id name roles isActive');
  if (!doctor || !doctor.isActive || !doctor.roles.includes('doctor')) {
    throw new NotFoundError('Active doctor not found');
  }

  const plan = await TreatmentPlan.create({
    patientId: patient._id,
    doctorId: doctor._id,
    title: input.title,
    description: input.description,
    estimatedTotalPaise: input.estimatedTotalPaise,
    status: input.status,
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'treatment_plan.create',
    entity: 'TreatmentPlan',
    entityId: plan.id,
    diff: {
      patientId: patient.id,
      estimatedTotalPaise: plan.estimatedTotalPaise,
      status: plan.status,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  return serializeTreatmentPlan(plan, doctor.name);
}

export async function updateTreatmentPlan(
  planId: string,
  input: {
    title?: string;
    description?: string | null;
    estimatedTotalPaise?: number;
    status?: TreatmentPlanStatus;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedTreatmentPlan> {
  const plan = await TreatmentPlan.findById(planId);
  if (!plan) {
    throw new NotFoundError('Treatment plan not found');
  }

  if (!actor.roles.includes('admin') && String(plan.doctorId) !== actor.id) {
    throw new ForbiddenError('You can only update your own treatment plans');
  }

  const fieldsUpdated: string[] = [];
  if (input.title !== undefined) {
    plan.title = input.title;
    fieldsUpdated.push('title');
  }
  if (input.description !== undefined) {
    plan.description =
      input.description === null || input.description === '' ? undefined : input.description;
    fieldsUpdated.push('description');
  }
  if (input.estimatedTotalPaise !== undefined) {
    plan.estimatedTotalPaise = input.estimatedTotalPaise;
    fieldsUpdated.push('estimatedTotalPaise');
  }
  if (input.status !== undefined) {
    plan.status = input.status;
    fieldsUpdated.push('status');
  }

  await plan.save();
  const doctor = await User.findById(plan.doctorId)
    .setOptions({ includeDeleted: true })
    .select('name');

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'treatment_plan.update',
    entity: 'TreatmentPlan',
    entityId: plan.id,
    diff: {
      patientId: String(plan.patientId),
      fieldsUpdated,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  return serializeTreatmentPlan(plan, doctor?.name ?? 'Clinic Doctor');
}
