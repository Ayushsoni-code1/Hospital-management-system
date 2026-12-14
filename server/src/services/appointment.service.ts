import mongoose, { type Types } from 'mongoose';
import type { AuthPrincipal } from '../config/roles.js';
import { withTransaction } from '../config/db.js';
import {
  Appointment,
  type AppointmentDocument,
  type AppointmentStatus,
} from '../models/Appointment.js';
import { ClinicalNote } from '../models/ClinicalNote.js';
import { markSoftDeleted } from '../models/plugins/softDelete.js';
import { Patient, type PatientDocument } from '../models/Patient.js';
import { User, type UserDocument } from '../models/User.js';
import { Visit, type VisitType } from '../models/Visit.js';
import {
  emitAppointmentUpdated,
  emitAppointmentsRefreshRequired,
  emitVisitUpdated,
} from '../realtime/socketBus.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { diffISTDays, getISTDateKey } from '../utils/time.js';
import { recordAudit } from './audit.service.js';
import { computeDisplayAgeYears, type PatientBadge } from './patient.service.js';
import {
  ensureVisitTokenCounter,
  insertVisitInSession,
  serializeVisits,
  type SerializedVisit,
} from './visit.service.js';

export type AppointmentBucket = 'overdue' | 'today' | 'upcoming' | 'closed';
export type AppointmentFilterBucket =
  'all' | 'active' | 'overdue' | 'today' | 'upcoming' | 'closed';

export interface SerializedAppointment {
  id: string;
  patientId: string;
  doctorId: string;
  scheduledDateIST: string;
  visitType: VisitType;
  reason: string;
  notes: string;
  status: AppointmentStatus;
  bucket: AppointmentBucket;
  isOverdue: boolean;
  daysOverdue: number;
  sourceVisitId: string | null;
  sourceNoteId: string | null;
  linkedVisitId: string | null;
  checkedInAt: string | null;
  cancelledReason: string;
  patient: {
    id: string;
    uhid: string;
    name: string;
    gender: string;
    displayAgeYears: number | null;
    mobile: string;
    allergies: string[];
    statusBadge: PatientBadge;
  };
  doctor: {
    id: string;
    name: string;
    speciality: string;
  };
  createdAt: string;
  updatedAt: string;
}

export function computeAppointmentBucket(
  status: AppointmentStatus,
  scheduledDateIST: string,
  todayIST: string,
): { bucket: AppointmentBucket; isOverdue: boolean; daysOverdue: number } {
  if (status === 'Checked In' || status === 'Completed' || status === 'Cancelled') {
    return { bucket: 'closed', isOverdue: false, daysOverdue: 0 };
  }
  if (status === 'Missed' || scheduledDateIST < todayIST) {
    const diff = scheduledDateIST < todayIST ? diffISTDays(scheduledDateIST, todayIST) : 0;
    return { bucket: 'overdue', isOverdue: true, daysOverdue: Math.max(0, diff) };
  }
  if (scheduledDateIST === todayIST) {
    return { bucket: 'today', isOverdue: false, daysOverdue: 0 };
  }
  return { bucket: 'upcoming', isOverdue: false, daysOverdue: 0 };
}

export async function serializeAppointments(
  docs: AppointmentDocument[],
  todayIST: string = getISTDateKey(),
): Promise<SerializedAppointment[]> {
  if (docs.length === 0) return [];

  const patientIds = Array.from(new Set(docs.map((d) => String(d.patientId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const doctorIds = Array.from(new Set(docs.map((d) => String(d.doctorId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );

  const [patients, doctors, visitCountsAgg] = await Promise.all([
    Patient.find({ _id: { $in: patientIds } })
      .setOptions({ includeDeleted: true })
      .select('uhid name gender dob ageYears mobile allergies'),
    User.find({ _id: { $in: doctorIds } })
      .setOptions({ includeDeleted: true })
      .select('name doctorProfile'),
    Visit.aggregate<{ _id: Types.ObjectId; count: number }>([
      {
        $match: {
          patientId: { $in: patientIds },
          isDeleted: { $ne: true },
          status: { $nin: ['Cancelled', 'No-show'] },
        },
      },
      { $group: { _id: '$patientId', count: { $sum: 1 } } },
    ]),
  ]);

  const patientMap = new Map<string, PatientDocument>(patients.map((p) => [p.id, p]));
  const doctorMap = new Map<string, UserDocument>(doctors.map((d) => [d.id, d]));
  const countMap = new Map<string, number>(
    visitCountsAgg.map((row) => [String(row._id), row.count]),
  );

  return docs.map((doc) => {
    const pid = String(doc.patientId);
    const did = String(doc.doctorId);
    const patient = patientMap.get(pid);
    const doctor = doctorMap.get(did);
    const nonCancelledCount = countMap.get(pid) ?? 0;
    const isReturning = doc.visitType === 'follow-up' || nonCancelledCount > 0;
    const { bucket, isOverdue, daysOverdue } = computeAppointmentBucket(
      doc.status,
      doc.scheduledDateIST,
      todayIST,
    );

    return {
      id: doc.id,
      patientId: pid,
      doctorId: did,
      scheduledDateIST: doc.scheduledDateIST,
      visitType: doc.visitType,
      reason: doc.reason ?? '',
      notes: doc.notes ?? '',
      status: doc.status,
      bucket,
      isOverdue,
      daysOverdue,
      sourceVisitId: doc.sourceVisitId ? String(doc.sourceVisitId) : null,
      sourceNoteId: doc.sourceNoteId ? String(doc.sourceNoteId) : null,
      linkedVisitId: doc.linkedVisitId ? String(doc.linkedVisitId) : null,
      checkedInAt: doc.checkedInAt ? doc.checkedInAt.toISOString() : null,
      cancelledReason: doc.cancelledReason ?? '',
      patient: {
        id: pid,
        uhid: patient?.uhid ?? '',
        name: patient?.name ?? 'Unknown Patient',
        gender: patient?.gender ?? 'other',
        displayAgeYears: patient ? computeDisplayAgeYears(patient.dob, patient.ageYears) : null,
        mobile: patient?.mobile ?? '',
        allergies: patient?.allergies ?? [],
        statusBadge: isReturning ? 'RETURNING' : 'NEW',
      },
      doctor: {
        id: did,
        name: doctor?.name ?? 'Clinic Doctor',
        speciality: doctor?.doctorProfile?.speciality ?? '',
      },
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  });
}

function sortAppointments(items: SerializedAppointment[]): SerializedAppointment[] {
  const bucketOrder: Record<AppointmentBucket, number> = {
    overdue: 0,
    today: 1,
    upcoming: 2,
    closed: 3,
  };
  return [...items].sort((a, b) => {
    const oa = bucketOrder[a.bucket];
    const ob = bucketOrder[b.bucket];
    if (oa !== ob) return oa - ob;
    if (a.bucket === 'closed') {
      if (a.scheduledDateIST !== b.scheduledDateIST) {
        return b.scheduledDateIST.localeCompare(a.scheduledDateIST);
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    }
    if (a.scheduledDateIST !== b.scheduledDateIST) {
      return a.scheduledDateIST.localeCompare(b.scheduledDateIST);
    }
    return a.createdAt.localeCompare(b.createdAt);
  });
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function listAppointments(
  query: {
    bucket?: AppointmentFilterBucket;
    doctorId?: string;
    patientId?: string;
    status?: AppointmentStatus;
    date?: string;
    q?: string;
  },
  actor: Pick<AuthPrincipal, 'id' | 'roles'>,
): Promise<{
  todayIST: string;
  appointments: SerializedAppointment[];
  counts: {
    overdue: number;
    today: number;
    upcoming: number;
    closed: number;
    activeTotal: number;
  };
}> {
  const todayIST = getISTDateKey();
  const isDeskOrAdmin = actor.roles.includes('receptionist') || actor.roles.includes('admin');

  if (!isDeskOrAdmin && query.doctorId && query.doctorId !== actor.id) {
    throw new ForbiddenError('Doctors can only view their own next appointments');
  }

  const baseFilter: Record<string, unknown> = {};
  if (!isDeskOrAdmin && !query.patientId) {
    baseFilter.doctorId = new mongoose.Types.ObjectId(actor.id);
  } else if (query.doctorId) {
    baseFilter.doctorId = new mongoose.Types.ObjectId(query.doctorId);
  }

  if (query.patientId) {
    baseFilter.patientId = new mongoose.Types.ObjectId(query.patientId);
  }
  if (query.date) {
    baseFilter.scheduledDateIST = query.date;
  }

  const searchQ = query.q?.trim() ?? '';
  if (searchQ) {
    const safeRegex = new RegExp(escapeRegex(searchQ), 'i');
    const [matchingPatients, matchingDoctors] = await Promise.all([
      Patient.find({
        $or: [{ name: safeRegex }, { uhid: safeRegex }, { mobile: safeRegex }],
      })
        .setOptions({ includeDeleted: true })
        .select('_id'),
      User.find({ name: safeRegex }).setOptions({ includeDeleted: true }).select('_id'),
    ]);

    baseFilter.$or = [
      { patientId: { $in: matchingPatients.map((p) => p._id) } },
      { doctorId: { $in: matchingDoctors.map((d) => d._id) } },
      { reason: safeRegex },
    ];
  }

  const activeStatuses: AppointmentStatus[] = ['Scheduled', 'Missed'];
  const closedStatuses: AppointmentStatus[] = ['Checked In', 'Completed', 'Cancelled'];
  const targetBucket = query.bucket ?? 'all';

  let rawDocs: AppointmentDocument[];
  let exactClosedCount: number | null = null;

  if (query.status) {
    const isClosedQuery = closedStatuses.includes(query.status);
    rawDocs = await Appointment.find({ ...baseFilter, status: query.status })
      .sort(
        isClosedQuery
          ? { scheduledDateIST: -1, updatedAt: -1 }
          : { scheduledDateIST: 1, createdAt: 1 },
      )
      .limit(500);
  } else {
    const needClosedDocs = targetBucket === 'all' || targetBucket === 'closed';
    const [activeDocs, closedDocs, totalClosed] = await Promise.all([
      Appointment.find({ ...baseFilter, status: { $in: activeStatuses } }).sort({
        scheduledDateIST: 1,
        createdAt: 1,
      }),
      needClosedDocs
        ? Appointment.find({ ...baseFilter, status: { $in: closedStatuses } })
            .sort({ scheduledDateIST: -1, updatedAt: -1 })
            .limit(500)
        : Promise.resolve([] as AppointmentDocument[]),
      Appointment.countDocuments({ ...baseFilter, status: { $in: closedStatuses } }),
    ]);
    rawDocs = [...activeDocs, ...closedDocs];
    exactClosedCount = totalClosed;
  }

  const serialized = sortAppointments(await serializeAppointments(rawDocs, todayIST));

  const counts = {
    overdue: 0,
    today: 0,
    upcoming: 0,
    closed: 0,
    activeTotal: 0,
  };
  for (const item of serialized) {
    counts[item.bucket] += 1;
    if (item.bucket !== 'closed') {
      counts.activeTotal += 1;
    }
  }
  if (exactClosedCount !== null) {
    counts.closed = exactClosedCount;
  }

  const filtered =
    targetBucket === 'all'
      ? serialized
      : targetBucket === 'active'
        ? serialized.filter((item) => item.bucket !== 'closed')
        : serialized.filter((item) => item.bucket === targetBucket);

  return {
    todayIST,
    appointments: filtered,
    counts,
  };
}

export async function createAppointment(
  input: {
    patientId: string;
    doctorId?: string;
    scheduledDateIST: string;
    visitType?: VisitType;
    reason?: string;
    notes?: string;
    sourceVisitId?: string;
    sourceNoteId?: string;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedAppointment> {
  const isDeskOrAdmin = actor.roles.includes('receptionist') || actor.roles.includes('admin');
  const resolvedDoctorId = isDeskOrAdmin ? input.doctorId : (input.doctorId ?? actor.id);

  if (!resolvedDoctorId) {
    throw new BadRequestError('Doctor selection is required when scheduling an appointment');
  }
  if (!isDeskOrAdmin && resolvedDoctorId !== actor.id) {
    throw new ForbiddenError('Doctors can only schedule appointments under their own name');
  }

  const [patient, doctor, actorUser] = await Promise.all([
    Patient.findById(input.patientId).select('_id'),
    User.findById(resolvedDoctorId).select('_id name roles isActive'),
    User.findById(actor.id).select('_id'),
  ]);

  if (!patient) {
    throw new NotFoundError('Patient not found');
  }
  if (!doctor || !doctor.isActive || !doctor.roles.includes('doctor')) {
    throw new NotFoundError('Active doctor not found');
  }
  if (!actorUser) {
    throw new NotFoundError('Staff account not found');
  }

  if (input.sourceVisitId) {
    const sourceVisit = await Visit.findById(input.sourceVisitId).select('_id patientId');
    if (!sourceVisit) {
      throw new NotFoundError('Source visit not found');
    }
    if (String(sourceVisit.patientId) !== patient.id) {
      throw new BadRequestError('Source visit does not belong to the selected patient');
    }
  }

  if (input.sourceNoteId) {
    const sourceNote = await ClinicalNote.findById(input.sourceNoteId).select('_id patientId');
    if (!sourceNote) {
      throw new NotFoundError('Source clinical note not found');
    }
    if (String(sourceNote.patientId) !== patient.id) {
      throw new BadRequestError('Source clinical note does not belong to the selected patient');
    }
  }

  const existingSameDay = await Appointment.findOne({
    patientId: patient._id,
    doctorId: doctor._id,
    scheduledDateIST: input.scheduledDateIST,
    status: 'Scheduled',
  }).select('_id');

  if (existingSameDay) {
    throw new ConflictError(
      'Patient already has a scheduled appointment with this doctor on this date',
      { existingId: existingSameDay.id },
      'APPOINTMENT_ALREADY_SCHEDULED',
    );
  }

  const created = await Appointment.create({
    patientId: patient._id,
    doctorId: doctor._id,
    scheduledDateIST: input.scheduledDateIST,
    visitType: input.visitType ?? 'follow-up',
    reason: input.reason?.trim() ?? '',
    notes: input.notes?.trim() ?? '',
    status: 'Scheduled',
    sourceVisitId: input.sourceVisitId
      ? new mongoose.Types.ObjectId(input.sourceVisitId)
      : undefined,
    sourceNoteId: input.sourceNoteId ? new mongoose.Types.ObjectId(input.sourceNoteId) : undefined,
    createdBy: actorUser._id,
    updatedBy: actorUser._id,
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'appointment.create',
    entity: 'Appointment',
    entityId: created.id,
    diff: {
      patientId: patient.id,
      doctorId: doctor.id,
      scheduledDateIST: created.scheduledDateIST,
      visitType: created.visitType,
      sourceVisitId: input.sourceVisitId ?? null,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeAppointments([created]);
  emitAppointmentUpdated(serialized!);
  return serialized!;
}

export async function updateAppointment(
  appointmentId: string,
  input: {
    scheduledDateIST?: string;
    doctorId?: string;
    visitType?: VisitType;
    reason?: string | null;
    notes?: string | null;
    status?: AppointmentStatus;
    cancelledReason?: string | null;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedAppointment> {
  const appt = await Appointment.findById(appointmentId);
  if (!appt) {
    throw new NotFoundError('Appointment not found');
  }

  const isDeskOrAdmin = actor.roles.includes('receptionist') || actor.roles.includes('admin');
  if (!isDeskOrAdmin && String(appt.doctorId) !== actor.id) {
    throw new ForbiddenError('Doctors can only modify their own appointments');
  }
  if (input.doctorId && !isDeskOrAdmin && input.doctorId !== actor.id) {
    throw new ForbiddenError('Doctors can only assign appointments to themselves');
  }

  if (appt.status === 'Checked In' || appt.status === 'Completed') {
    throw new ConflictError(
      `Appointment is already "${appt.status}" and cannot be modified`,
      undefined,
      'APPOINTMENT_ALREADY_CLOSED',
    );
  }

  if (input.status === 'Checked In' || input.status === 'Completed') {
    throw new ConflictError(
      'Use check-in to move a scheduled appointment into today’s visit queue',
      undefined,
      'INVALID_APPOINTMENT_STATUS_CHANGE',
    );
  }

  const isRescheduling = Boolean(input.scheduledDateIST) || input.status === 'Scheduled';
  if (appt.status === 'Cancelled' && !isRescheduling) {
    throw new ConflictError(
      'Cancelled appointments can only be reopened by rescheduling',
      undefined,
      'APPOINTMENT_ALREADY_CLOSED',
    );
  }

  const fieldsUpdated: string[] = [];

  if (input.doctorId && input.doctorId !== String(appt.doctorId)) {
    const newDoctor = await User.findById(input.doctorId).select('_id roles isActive');
    if (!newDoctor || !newDoctor.isActive || !newDoctor.roles.includes('doctor')) {
      throw new NotFoundError('Active doctor not found');
    }
    appt.doctorId = newDoctor._id;
    fieldsUpdated.push('doctorId');
  }

  const targetDateIST = input.scheduledDateIST ?? appt.scheduledDateIST;
  const nextStatus: AppointmentStatus =
    input.status ?? (input.scheduledDateIST ? 'Scheduled' : appt.status);

  if (nextStatus === 'Scheduled') {
    const dup = await Appointment.findOne({
      _id: { $ne: appt._id },
      patientId: appt.patientId,
      doctorId: appt.doctorId,
      scheduledDateIST: targetDateIST,
      status: 'Scheduled',
    }).select('_id');
    if (dup) {
      throw new ConflictError(
        'Patient already has a scheduled appointment with this doctor on this date',
        { existingId: dup.id },
        'APPOINTMENT_ALREADY_SCHEDULED',
      );
    }
  }

  if (input.scheduledDateIST !== undefined && input.scheduledDateIST !== appt.scheduledDateIST) {
    appt.scheduledDateIST = input.scheduledDateIST;
    fieldsUpdated.push('scheduledDateIST');
  }
  if (input.visitType !== undefined && input.visitType !== appt.visitType) {
    appt.visitType = input.visitType;
    fieldsUpdated.push('visitType');
  }
  if (input.reason !== undefined) {
    appt.reason = input.reason === null ? '' : input.reason.trim();
    fieldsUpdated.push('reason');
  }
  if (input.notes !== undefined) {
    appt.notes = input.notes === null ? '' : input.notes.trim();
    fieldsUpdated.push('notes');
  }
  if (nextStatus !== appt.status) {
    appt.status = nextStatus;
    fieldsUpdated.push('status');
  }
  if (nextStatus === 'Cancelled') {
    if (input.cancelledReason !== undefined) {
      appt.cancelledReason =
        input.cancelledReason === null ? undefined : input.cancelledReason.trim();
      fieldsUpdated.push('cancelledReason');
    }
  } else if (nextStatus === 'Scheduled') {
    appt.cancelledReason = undefined;
  }

  appt.updatedBy = new mongoose.Types.ObjectId(actor.id);
  await appt.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'appointment.update',
    entity: 'Appointment',
    entityId: appt.id,
    diff: {
      fieldsUpdated,
      status: appt.status,
      scheduledDateIST: appt.scheduledDateIST,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeAppointments([appt]);
  emitAppointmentUpdated(serialized!);
  return serialized!;
}

export async function checkInAppointment(
  appointmentId: string,
  input: {
    queueStatus?: 'Expected' | 'Arrived' | 'Waiting';
    doctorId?: string;
    chiefComplaint?: string;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<{ appointment: SerializedAppointment; visit: SerializedVisit }> {
  const apptMeta = await Appointment.findById(appointmentId).select(
    'patientId doctorId status reason visitType',
  );
  if (!apptMeta) {
    throw new NotFoundError('Appointment not found');
  }

  const isDeskOrAdmin = actor.roles.includes('receptionist') || actor.roles.includes('admin');
  if (!isDeskOrAdmin && String(apptMeta.doctorId) !== actor.id) {
    throw new ForbiddenError('Doctors can only check in their own appointments');
  }

  const resolvedDoctorId = input.doctorId ?? String(apptMeta.doctorId);
  if (!isDeskOrAdmin && resolvedDoctorId !== actor.id) {
    throw new ForbiddenError('Doctors can only create visits assigned to themselves');
  }

  const [patient, doctor, actorUser] = await Promise.all([
    Patient.findById(apptMeta.patientId).select('_id'),
    User.findById(resolvedDoctorId).select('_id name roles isActive'),
    User.findById(actor.id).select('_id name'),
  ]);

  if (!patient) {
    throw new NotFoundError('Patient not found');
  }
  if (!doctor || !doctor.isActive || !doctor.roles.includes('doctor')) {
    throw new NotFoundError('Active doctor not found');
  }
  if (!actorUser) {
    throw new NotFoundError('Staff account not found');
  }

  const queueStatus = input.queueStatus ?? 'Waiting';
  const now = new Date();
  const dateKey = getISTDateKey(now);
  const tokenKey =
    queueStatus === 'Waiting'
      ? await ensureVisitTokenCounter(doctor.id, dateKey)
      : `visit_token:${doctor.id}:${dateKey}`;

  const { updatedAppt, createdVisit } = await withTransaction(async (session) => {
    const appt = await Appointment.findById(appointmentId, null, { session });
    if (!appt) {
      throw new NotFoundError('Appointment not found');
    }
    if (appt.status !== 'Scheduled' && appt.status !== 'Missed') {
      throw new ConflictError(
        `Appointment is already "${appt.status}" and cannot be checked in`,
        undefined,
        'APPOINTMENT_NOT_CHECKIN_ELIGIBLE',
      );
    }

    const complaint = input.chiefComplaint?.trim() || appt.reason?.trim() || '';
    const visit = await insertVisitInSession(session, {
      patientObjectId: patient._id,
      doctorObjectId: doctor._id,
      dateKey,
      tokenKey,
      type: appt.visitType,
      chiefComplaint: complaint,
      status: queueStatus,
      note: 'Checked in from next appointment list',
      actorUser,
      now,
    });

    appt.doctorId = doctor._id;
    appt.status = 'Checked In';
    appt.linkedVisitId = visit._id;
    appt.checkedInAt = now;
    appt.updatedBy = actorUser._id;
    await appt.save({ session });

    return { updatedAppt: appt, createdVisit: visit };
  });

  await Promise.all([
    recordAudit({
      actorId: actor.id,
      actorRoles: actor.roles,
      action: 'visit.create',
      entity: 'Visit',
      entityId: createdVisit.id,
      diff: {
        date: createdVisit.date,
        doctorId: String(createdVisit.doctorId),
        status: createdVisit.status,
        type: createdVisit.type,
        queueToken: createdVisit.token ?? null,
        fromAppointmentId: updatedAppt.id,
      },
      ip: auditMeta.ip,
      userAgent: auditMeta.userAgent,
    }),
    recordAudit({
      actorId: actor.id,
      actorRoles: actor.roles,
      action: 'appointment.check_in',
      entity: 'Appointment',
      entityId: updatedAppt.id,
      diff: {
        visitId: createdVisit.id,
        queueStatus: createdVisit.status,
        queueToken: createdVisit.token ?? null,
      },
      ip: auditMeta.ip,
      userAgent: auditMeta.userAgent,
    }),
  ]);

  const [[serializedAppt], [serializedVisit]] = await Promise.all([
    serializeAppointments([updatedAppt]),
    serializeVisits([createdVisit]),
  ]);

  emitVisitUpdated(serializedVisit!);
  emitAppointmentUpdated(serializedAppt!);

  return {
    appointment: serializedAppt!,
    visit: serializedVisit!,
  };
}

export async function deleteAppointment(
  appointmentId: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<void> {
  const appt = await Appointment.findById(appointmentId);
  if (!appt) {
    throw new NotFoundError('Appointment not found');
  }

  await markSoftDeleted(appt, actor.id);

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'appointment.soft_delete',
    entity: 'Appointment',
    entityId: appt.id,
    diff: {
      scheduledDateIST: appt.scheduledDateIST,
      status: appt.status,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  emitAppointmentsRefreshRequired(String(appt.doctorId));
}
