import mongoose, { type ClientSession, type Types } from 'mongoose';
import type { AuthPrincipal } from '../config/roles.js';
import { withTransaction } from '../config/db.js';
import { Appointment } from '../models/Appointment.js';
import { ClinicSettings } from '../models/ClinicSettings.js';
import { Counter, nextSequence } from '../models/Counter.js';
import { Patient, type PatientDocument } from '../models/Patient.js';
import { User, type UserDocument } from '../models/User.js';
import {
  Visit,
  type VisitDocument,
  type VisitStatus,
  type VisitType,
  type VisitVitals,
} from '../models/Visit.js';
import {
  emitAppointmentsRefreshRequired,
  emitClinicSnapshotRefresh,
  emitVisitUpdated,
} from '../realtime/socketBus.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { getISTDateKey } from '../utils/time.js';
import { recordAudit } from './audit.service.js';
import { computeDisplayAgeYears, type PatientBadge } from './patient.service.js';
import {
  assertVisitTransition,
  TERMINAL_VISIT_STATUSES,
  WAITING_TIMER_STATUSES,
} from './visitStateMachine.js';

export interface SerializedVisitStatusHistory {
  from: VisitStatus | null;
  to: VisitStatus;
  by: string | null;
  byName: string;
  at: string;
  reason: string;
}

export interface SerializedVisit {
  id: string;
  patientId: string;
  doctorId: string;
  date: string;
  token: number | null;
  type: VisitType;
  chiefComplaint: string;
  status: VisitStatus;
  holdReason: string;
  statusHistory: SerializedVisitStatusHistory[];
  checkInAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  waitingAccumulatedMs: number;
  waitingSince: string | null;
  needsReview: boolean;
  reviewReason: string;
  vitals: VisitVitals | null;
  createdAt: string;
  updatedAt: string;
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
  duesPendingPaise: number;
}

interface RawInvoiceTotal {
  _id: Types.ObjectId;
  patientId: Types.ObjectId;
  kind?: 'invoice' | 'credit_note';
  creditNoteForInvoiceId?: Types.ObjectId;
  totalPaise?: number;
}

interface RawPaymentTotal {
  invoiceId?: Types.ObjectId;
  patientId: Types.ObjectId;
  amountPaise?: number;
}

async function ensureCounterDoc(key: string): Promise<void> {
  try {
    await Counter.updateOne({ key }, { $setOnInsert: { seq: 0 } }, { upsert: true });
  } catch {
    // Ignore benign duplicate-key race on initial counter creation
  }
}

function sortQueueVisits(visits: VisitDocument[]): VisitDocument[] {
  return [...visits].sort((a, b) => {
    const aHasToken = typeof a.token === 'number';
    const bHasToken = typeof b.token === 'number';
    if (aHasToken && bHasToken) {
      if (a.token! !== b.token!) return a.token! - b.token!;
    } else if (aHasToken !== bHasToken) {
      return aHasToken ? -1 : 1;
    }
    const aTime = (a.checkInAt ?? a.createdAt).getTime();
    const bTime = (b.checkInAt ?? b.createdAt).getTime();
    return aTime - bTime;
  });
}

export async function serializeVisits(visits: VisitDocument[]): Promise<SerializedVisit[]> {
  if (visits.length === 0) return [];

  const patientIds = Array.from(new Set(visits.map((v) => String(v.patientId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const doctorIds = Array.from(new Set(visits.map((v) => String(v.doctorId)))).map(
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

  const duesMap = new Map<string, number>();
  if (mongoose.connection.db) {
    const db = mongoose.connection.db;
    const [invoices, payments] = await Promise.all([
      db
        .collection<RawInvoiceTotal>('invoices')
        .find({
          patientId: { $in: patientIds },
          isDeleted: { $ne: true },
          status: { $in: ['draft', 'finalized'] },
        })
        .project<RawInvoiceTotal>({
          _id: 1,
          patientId: 1,
          kind: 1,
          creditNoteForInvoiceId: 1,
          totalPaise: 1,
        })
        .toArray(),
      db
        .collection<RawPaymentTotal>('payments')
        .find({
          patientId: { $in: patientIds },
          isDeleted: { $ne: true },
        })
        .project<RawPaymentTotal>({ invoiceId: 1, patientId: 1, amountPaise: 1 })
        .toArray(),
    ]);

    const creditedIds = new Set<string>(
      invoices
        .filter((inv) => inv.kind === 'credit_note' && inv.creditNoteForInvoiceId)
        .map((inv) => String(inv.creditNoteForInvoiceId)),
    );

    const activeInvoicesById = new Map<string, { patientId: string; totalPaise: number }>();
    for (const inv of invoices) {
      if (inv.kind === 'credit_note' || creditedIds.has(String(inv._id))) continue;
      activeInvoicesById.set(String(inv._id), {
        patientId: String(inv.patientId),
        totalPaise: inv.totalPaise ?? 0,
      });
    }
    const paidByInvoice = new Map<string, number>();
    const unlinkedPaidByPatient = new Map<string, number>();
    for (const pay of payments) {
      const pid = String(pay.patientId);
      if (pay.invoiceId) {
        const invId = String(pay.invoiceId);
        if (!activeInvoicesById.has(invId)) continue;
        paidByInvoice.set(invId, (paidByInvoice.get(invId) ?? 0) + (pay.amountPaise ?? 0));
      } else {
        unlinkedPaidByPatient.set(
          pid,
          (unlinkedPaidByPatient.get(pid) ?? 0) + (pay.amountPaise ?? 0),
        );
      }
    }
    const outstandingByPatient = new Map<string, number>();
    for (const [invId, inv] of activeInvoicesById.entries()) {
      const invPaid = Math.max(0, paidByInvoice.get(invId) ?? 0);
      const invBalance = Math.max(0, inv.totalPaise - invPaid);
      outstandingByPatient.set(
        inv.patientId,
        (outstandingByPatient.get(inv.patientId) ?? 0) + invBalance,
      );
    }
    for (const pid of patientIds) {
      const key = String(pid);
      duesMap.set(
        key,
        Math.max(
          0,
          (outstandingByPatient.get(key) ?? 0) - Math.max(0, unlinkedPaidByPatient.get(key) ?? 0),
        ),
      );
    }
  }

  return visits.map((visit) => {
    const pid = String(visit.patientId);
    const did = String(visit.doctorId);
    const patient = patientMap.get(pid);
    const doctor = doctorMap.get(did);
    const nonCancelledCount = countMap.get(pid) ?? 0;
    const isReturning = visit.type === 'follow-up' || nonCancelledCount > 1;

    const serializedVitals = visit.vitals
      ? {
          ...(visit.vitals.tempC !== undefined ? { tempC: visit.vitals.tempC } : {}),
          ...(visit.vitals.bpSystolic !== undefined ? { bpSystolic: visit.vitals.bpSystolic } : {}),
          ...(visit.vitals.bpDiastolic !== undefined
            ? { bpDiastolic: visit.vitals.bpDiastolic }
            : {}),
          ...(visit.vitals.pulseBpm !== undefined ? { pulseBpm: visit.vitals.pulseBpm } : {}),
          ...(visit.vitals.spo2Pct !== undefined ? { spo2Pct: visit.vitals.spo2Pct } : {}),
          ...(visit.vitals.weightKg !== undefined ? { weightKg: visit.vitals.weightKg } : {}),
          ...(visit.vitals.heightCm !== undefined ? { heightCm: visit.vitals.heightCm } : {}),
        }
      : null;

    return {
      id: visit.id,
      patientId: pid,
      doctorId: did,
      date: visit.date,
      token: visit.token ?? null,
      type: visit.type,
      chiefComplaint: visit.chiefComplaint ?? '',
      status: visit.status,
      holdReason: visit.holdReason ?? '',
      statusHistory: (visit.statusHistory ?? []).map((entry) => ({
        from: entry.from ?? null,
        to: entry.to,
        by: entry.by ? String(entry.by) : null,
        byName: entry.byName,
        at: entry.at.toISOString(),
        reason: entry.reason ?? '',
      })),
      checkInAt: visit.checkInAt ? visit.checkInAt.toISOString() : null,
      startedAt: visit.startedAt ? visit.startedAt.toISOString() : null,
      endedAt: visit.endedAt ? visit.endedAt.toISOString() : null,
      waitingAccumulatedMs: visit.waitingAccumulatedMs ?? 0,
      waitingSince: visit.waitingSince ? visit.waitingSince.toISOString() : null,
      needsReview: Boolean(visit.needsReview),
      reviewReason: visit.reviewReason ?? '',
      vitals:
        serializedVitals && Object.keys(serializedVitals).length > 0 ? serializedVitals : null,
      createdAt: visit.createdAt.toISOString(),
      updatedAt: visit.updatedAt.toISOString(),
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
      duesPendingPaise: duesMap.get(pid) ?? 0,
    };
  });
}

export async function ensureVisitTokenCounter(
  doctorId: string,
  dateKey: string = getISTDateKey(),
): Promise<string> {
  const tokenKey = `visit_token:${doctorId}:${dateKey}`;
  await ensureCounterDoc(tokenKey);
  return tokenKey;
}

export async function insertVisitInSession(
  session: ClientSession,
  params: {
    patientObjectId: Types.ObjectId;
    doctorObjectId: Types.ObjectId;
    dateKey: string;
    tokenKey: string;
    type: VisitType;
    chiefComplaint?: string;
    status: 'Expected' | 'Arrived' | 'Waiting';
    note?: string;
    actorUser: { _id: Types.ObjectId; name: string };
    now: Date;
  },
): Promise<VisitDocument> {
  const isWaiting = WAITING_TIMER_STATUSES.has(params.status);
  const token =
    params.status === 'Waiting' ? await nextSequence(params.tokenKey, session) : undefined;

  const docs = await Visit.create(
    [
      {
        patientId: params.patientObjectId,
        doctorId: params.doctorObjectId,
        date: params.dateKey,
        token,
        type: params.type,
        chiefComplaint: params.chiefComplaint?.trim() ?? '',
        status: params.status,
        statusHistory: [
          {
            from: null,
            to: params.status,
            by: params.actorUser._id,
            byName: params.actorUser.name,
            at: params.now,
            reason: params.note?.trim() || undefined,
          },
        ],
        checkInAt: isWaiting ? params.now : undefined,
        waitingAccumulatedMs: 0,
        waitingSince: isWaiting ? params.now : undefined,
        needsReview: false,
      },
    ],
    { session },
  );
  return docs[0]!;
}

export async function createVisit(
  input: {
    patientId: string;
    doctorId: string;
    type: VisitType;
    chiefComplaint?: string;
    status: 'Expected' | 'Arrived' | 'Waiting';
    note?: string;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedVisit> {
  const isDeskOrAdmin = actor.roles.includes('receptionist') || actor.roles.includes('admin');
  if (!isDeskOrAdmin && input.doctorId !== actor.id) {
    throw new ForbiddenError('Doctors can only create visits assigned to themselves');
  }

  const [patient, doctor, actorUser] = await Promise.all([
    Patient.findById(input.patientId).select('_id'),
    User.findById(input.doctorId).select('_id name roles isActive'),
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

  const now = new Date();
  const dateKey = getISTDateKey(now);
  const initialStatus = input.status;
  const tokenKey =
    initialStatus === 'Waiting'
      ? await ensureVisitTokenCounter(doctor.id, dateKey)
      : `visit_token:${doctor.id}:${dateKey}`;

  const { createdVisit, linkedAppointment } = await withTransaction(async (session) => {
    const visit = await insertVisitInSession(session, {
      patientObjectId: patient._id,
      doctorObjectId: doctor._id,
      dateKey,
      tokenKey,
      type: input.type,
      chiefComplaint: input.chiefComplaint,
      status: initialStatus,
      note: input.note,
      actorUser,
      now,
    });

    const matchingAppt = await Appointment.findOne(
      {
        patientId: patient._id,
        doctorId: doctor._id,
        scheduledDateIST: dateKey,
        status: 'Scheduled',
      },
      null,
      { session },
    );

    if (matchingAppt) {
      matchingAppt.status = 'Checked In';
      matchingAppt.linkedVisitId = visit._id;
      matchingAppt.checkedInAt = now;
      matchingAppt.updatedBy = actorUser._id;
      await matchingAppt.save({ session });
    }

    return { createdVisit: visit, linkedAppointment: matchingAppt };
  });

  await recordAudit({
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
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  if (linkedAppointment) {
    await recordAudit({
      actorId: actor.id,
      actorRoles: actor.roles,
      action: 'appointment.check_in',
      entity: 'Appointment',
      entityId: linkedAppointment.id,
      diff: {
        visitId: createdVisit.id,
        queueStatus: createdVisit.status,
        queueToken: createdVisit.token ?? null,
        autoLinkedFromDirectVisit: true,
      },
      ip: auditMeta.ip,
      userAgent: auditMeta.userAgent,
    });
    emitAppointmentsRefreshRequired(String(createdVisit.doctorId));
  }

  const [serialized] = await serializeVisits([createdVisit]);
  emitVisitUpdated(serialized!);
  return serialized!;
}

export async function transitionVisitStatus(
  visitId: string,
  input: {
    status: VisitStatus;
    reason?: string;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedVisit> {
  const actorUser = await User.findById(actor.id).select('_id name');
  if (!actorUser) {
    throw new NotFoundError('Staff account not found');
  }

  const visitMeta = await Visit.findById(visitId).select('doctorId date');
  if (!visitMeta) {
    throw new NotFoundError('Visit not found');
  }
  const tokenKey = `visit_token:${String(visitMeta.doctorId)}:${visitMeta.date}`;
  const consultLockKey = `consult_lock:${String(visitMeta.doctorId)}:${visitMeta.date}`;
  if (input.status === 'Waiting' || input.status === 'In Consultation') {
    await ensureCounterDoc(tokenKey);
  }
  if (input.status === 'In Consultation') {
    await ensureCounterDoc(consultLockKey);
  }

  const now = new Date();
  let previousStatus: VisitStatus = 'Expected';

  const updatedVisit = await withTransaction(async (session) => {
    const visit = await Visit.findById(visitId, null, { session });
    if (!visit) {
      throw new NotFoundError('Visit not found');
    }

    const isDeskOrAdmin = actor.roles.includes('receptionist') || actor.roles.includes('admin');
    if (!isDeskOrAdmin && String(visit.doctorId) !== actor.id) {
      throw new ForbiddenError('Doctors can only update visits assigned to themselves');
    }

    previousStatus = visit.status;
    assertVisitTransition({
      from: visit.status,
      to: input.status,
      actorRoles: actor.roles,
      reason: input.reason,
    });

    if (input.status === 'In Consultation') {
      const settings = await ClinicSettings.findOne({ singletonKey: 'default' }, null, { session });
      const singleLimit = settings?.singleConsultationPerDoctor ?? true;
      if (singleLimit) {
        // Acquire a per-doctor-per-day write lock inside the transaction so concurrent
        // In Consultation requests serialize rather than bypassing snapshot isolation.
        await nextSequence(consultLockKey, session);
        const activeConsult = await Visit.findOne(
          {
            _id: { $ne: visit._id },
            doctorId: visit.doctorId,
            date: visit.date,
            status: 'In Consultation',
          },
          null,
          { session },
        );
        if (activeConsult) {
          throw new ConflictError(
            'This doctor already has a patient In Consultation. Hold or complete the current visit first.',
            { activeVisitId: activeConsult.id },
            'SINGLE_CONSULTATION_LIMIT',
          );
        }
      }
    }

    const wasWaiting = WAITING_TIMER_STATUSES.has(visit.status);
    const willWait = WAITING_TIMER_STATUSES.has(input.status);

    if (wasWaiting && !willWait && visit.waitingSince) {
      visit.waitingAccumulatedMs =
        (visit.waitingAccumulatedMs ?? 0) +
        Math.max(0, now.getTime() - visit.waitingSince.getTime());
      visit.waitingSince = undefined;
    } else if (!wasWaiting && willWait) {
      visit.waitingSince = now;
    }

    if (
      !visit.checkInAt &&
      (input.status === 'Arrived' ||
        input.status === 'Waiting' ||
        input.status === 'In Consultation')
    ) {
      visit.checkInAt = now;
    }

    if ((input.status === 'Waiting' || input.status === 'In Consultation') && !visit.token) {
      visit.token = await nextSequence(
        `visit_token:${String(visit.doctorId)}:${visit.date}`,
        session,
      );
    }

    if (input.status === 'In Consultation' && !visit.startedAt) {
      visit.startedAt = now;
    }

    if (TERMINAL_VISIT_STATUSES.has(input.status)) {
      visit.endedAt = now;
      visit.needsReview = false;
      visit.reviewReason = undefined;
    }

    visit.status = input.status;
    visit.holdReason = input.status === 'On Hold' ? input.reason?.trim() : undefined;

    visit.statusHistory.push({
      from: previousStatus,
      to: input.status,
      by: actorUser._id,
      byName: actorUser.name,
      at: now,
      reason: input.reason?.trim() || undefined,
    });

    await visit.save({ session });

    if (input.status === 'Completed' || input.status === 'No-show') {
      const nextApptStatus = input.status === 'Completed' ? 'Completed' : 'Missed';
      await Appointment.updateMany(
        {
          linkedVisitId: visit._id,
          isDeleted: { $ne: true },
          status: { $in: ['Scheduled', 'Checked In'] },
        },
        { $set: { status: nextApptStatus, updatedBy: actorUser._id } },
        { session },
      );
    } else if (input.status === 'Cancelled') {
      await Appointment.updateMany(
        {
          linkedVisitId: visit._id,
          isDeleted: { $ne: true },
          status: 'Checked In',
        },
        {
          $set: { status: 'Scheduled', updatedBy: actorUser._id },
          $unset: { linkedVisitId: 1, checkedInAt: 1 },
        },
        { session },
      );
    }

    return visit;
  });

  if (
    updatedVisit.status === 'Completed' ||
    updatedVisit.status === 'No-show' ||
    updatedVisit.status === 'Cancelled'
  ) {
    emitAppointmentsRefreshRequired(String(updatedVisit.doctorId));
  }

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'visit.status_change',
    entity: 'Visit',
    entityId: updatedVisit.id,
    diff: {
      from: previousStatus,
      to: updatedVisit.status,
      queueToken: updatedVisit.token ?? null,
      reason: input.reason?.trim() || undefined,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeVisits([updatedVisit]);
  emitVisitUpdated(serialized!);
  return serialized!;
}

export async function updateVisitVitals(
  visitId: string,
  input: {
    tempC?: number | null;
    bpSystolic?: number | null;
    bpDiastolic?: number | null;
    pulseBpm?: number | null;
    spo2Pct?: number | null;
    weightKg?: number | null;
    heightCm?: number | null;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedVisit> {
  const visit = await Visit.findById(visitId);
  if (!visit) {
    throw new NotFoundError('Visit not found');
  }

  const isDeskOrAdmin = actor.roles.includes('receptionist') || actor.roles.includes('admin');
  if (!isDeskOrAdmin && String(visit.doctorId) !== actor.id) {
    throw new ForbiddenError('Doctors can only update vitals for visits assigned to themselves');
  }

  const current: Record<string, number | undefined> = {
    ...(visit.vitals?.tempC !== undefined ? { tempC: visit.vitals.tempC } : {}),
    ...(visit.vitals?.bpSystolic !== undefined ? { bpSystolic: visit.vitals.bpSystolic } : {}),
    ...(visit.vitals?.bpDiastolic !== undefined ? { bpDiastolic: visit.vitals.bpDiastolic } : {}),
    ...(visit.vitals?.pulseBpm !== undefined ? { pulseBpm: visit.vitals.pulseBpm } : {}),
    ...(visit.vitals?.spo2Pct !== undefined ? { spo2Pct: visit.vitals.spo2Pct } : {}),
    ...(visit.vitals?.weightKg !== undefined ? { weightKg: visit.vitals.weightKg } : {}),
    ...(visit.vitals?.heightCm !== undefined ? { heightCm: visit.vitals.heightCm } : {}),
  };

  const keys = [
    'tempC',
    'bpSystolic',
    'bpDiastolic',
    'pulseBpm',
    'spo2Pct',
    'weightKg',
    'heightCm',
  ] as const;

  const updatedKeys: string[] = [];
  for (const key of keys) {
    const val = input[key];
    if (val === undefined) continue;
    if (val === null) {
      delete current[key];
    } else {
      current[key] = val;
    }
    updatedKeys.push(key);
  }

  visit.vitals = Object.keys(current).length > 0 ? (current as VisitVitals) : undefined;
  await visit.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'visit.vitals_update',
    entity: 'Visit',
    entityId: visit.id,
    diff: { updatedKeys },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeVisits([visit]);
  emitVisitUpdated(serialized!);
  return serialized!;
}

export async function listVisits(
  query: {
    date?: string;
    doctorId?: string;
    status?: VisitStatus;
    patientId?: string;
    includeReview?: boolean;
  },
  actor: Pick<AuthPrincipal, 'id' | 'roles'>,
): Promise<{
  date: string;
  visits: SerializedVisit[];
  flaggedVisits: SerializedVisit[];
}> {
  const targetDate = query.date ?? getISTDateKey();
  const isDeskOrAdmin = actor.roles.includes('receptionist') || actor.roles.includes('admin');

  if (!isDeskOrAdmin && query.doctorId && query.doctorId !== actor.id) {
    throw new ForbiddenError('Doctors can only view their own visit queue');
  }

  const filter: Record<string, unknown> = { date: targetDate };
  if (!isDeskOrAdmin) {
    filter.doctorId = new mongoose.Types.ObjectId(actor.id);
  } else if (query.doctorId) {
    filter.doctorId = new mongoose.Types.ObjectId(query.doctorId);
  }

  if (query.status) {
    filter.status = query.status;
  }
  if (query.patientId) {
    filter.patientId = new mongoose.Types.ObjectId(query.patientId);
  }

  const rawVisits = await Visit.find(filter);
  const sortedVisits = sortQueueVisits(rawVisits);

  let flaggedDocs: VisitDocument[] = [];
  if (query.includeReview !== false) {
    const todayKey = getISTDateKey();
    const reviewFilter: Record<string, unknown> = {
      needsReview: true,
      date: { $lt: todayKey },
    };
    if (!isDeskOrAdmin) {
      reviewFilter.doctorId = new mongoose.Types.ObjectId(actor.id);
    } else if (query.doctorId) {
      reviewFilter.doctorId = new mongoose.Types.ObjectId(query.doctorId);
    }
    flaggedDocs = await Visit.find(reviewFilter).sort({ date: -1, createdAt: 1 }).limit(50);
  }

  const [visits, flaggedVisits] = await Promise.all([
    serializeVisits(sortedVisits),
    serializeVisits(flaggedDocs),
  ]);

  return {
    date: targetDate,
    visits,
    flaggedVisits,
  };
}

export async function getQueueSnapshotForPrincipal(
  principal: Pick<AuthPrincipal, 'id' | 'roles'>,
  doctorIdFilter?: string,
) {
  const isDeskOrAdmin =
    principal.roles.includes('receptionist') || principal.roles.includes('admin');
  const safeDoctorId = isDeskOrAdmin ? doctorIdFilter : principal.id;

  return listVisits(
    {
      date: getISTDateKey(),
      doctorId: safeDoctorId,
      includeReview: true,
    },
    principal,
  );
}

export async function runMidnightRollover(referenceDate: Date = new Date()): Promise<{
  todayIST: string;
  markedNoShowCount: number;
  flaggedForReviewCount: number;
}> {
  const todayIST = getISTDateKey(referenceDate);

  const expectedPastVisits = await Visit.find({
    date: { $lt: todayIST },
    status: 'Expected',
  });

  const updatedVisits: VisitDocument[] = [];

  for (const visit of expectedPastVisits) {
    visit.status = 'No-show';
    visit.endedAt = referenceDate;
    visit.dayClosedAt = referenceDate;
    visit.needsReview = false;
    visit.statusHistory.push({
      from: 'Expected',
      to: 'No-show',
      byName: 'System (Midnight Rollover)',
      at: referenceDate,
      reason: 'Midnight IST rollover',
    });
    await visit.save();
    await Appointment.updateMany(
      {
        linkedVisitId: visit._id,
        isDeleted: { $ne: true },
        status: { $in: ['Scheduled', 'Checked In'] },
      },
      { $set: { status: 'Missed' } },
    );
    updatedVisits.push(visit);
  }

  const unfinishedVisits = await Visit.find({
    date: { $lt: todayIST },
    status: { $in: ['Arrived', 'Waiting', 'On Hold', 'In Consultation'] },
    needsReview: { $ne: true },
  });

  for (const visit of unfinishedVisits) {
    if (visit.waitingSince) {
      visit.waitingAccumulatedMs =
        (visit.waitingAccumulatedMs ?? 0) +
        Math.max(0, referenceDate.getTime() - visit.waitingSince.getTime());
      visit.waitingSince = undefined;
    }
    visit.needsReview = true;
    visit.reviewReason = 'Unfinished at midnight IST rollover';
    visit.dayClosedAt = referenceDate;
    await visit.save();
    updatedVisits.push(visit);
  }

  if (expectedPastVisits.length > 0) {
    emitAppointmentsRefreshRequired();
  }

  if (updatedVisits.length > 0) {
    const serializedAll = await serializeVisits(updatedVisits);
    for (const item of serializedAll) {
      emitVisitUpdated(item);
    }

    await recordAudit({
      action: 'visit.midnight_rollover',
      entity: 'Visit',
      diff: {
        todayIST,
        markedNoShowCount: expectedPastVisits.length,
        flaggedForReviewCount: unfinishedVisits.length,
      },
      ip: 'system',
    });
  }

  // Always notify connected reception and doctor clients on day rollover so date keys refresh.
  emitClinicSnapshotRefresh(todayIST);

  return {
    todayIST,
    markedNoShowCount: expectedPastVisits.length,
    flaggedForReviewCount: unfinishedVisits.length,
  };
}

export function msUntilNextISTMidnight(now: Date = new Date()): number {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const shifted = now.getTime() + istOffsetMs;
  const dayMs = 24 * 60 * 60 * 1000;
  const nextMidnightShifted = (Math.floor(shifted / dayMs) + 1) * dayMs + 5000;
  return Math.max(1000, nextMidnightShifted - shifted);
}

let rolloverTimer: NodeJS.Timeout | null = null;

export function startMidnightRolloverScheduler(): () => void {
  const scheduleNext = () => {
    const delayMs = msUntilNextISTMidnight(new Date());
    rolloverTimer = setTimeout(async () => {
      try {
        const result = await runMidnightRollover(new Date());
        logger.info('Midnight IST visit rollover completed', result);
      } catch (err) {
        logger.error('Midnight IST visit rollover failed', {
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      } finally {
        scheduleNext();
      }
    }, delayMs);
    rolloverTimer.unref();
  };

  void runMidnightRollover(new Date()).catch((err) => {
    logger.error('Startup visit rollover catch-up failed', {
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  });

  scheduleNext();

  return () => {
    if (rolloverTimer) {
      clearTimeout(rolloverTimer);
      rolloverTimer = null;
    }
  };
}
