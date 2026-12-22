import mongoose, { type ClientSession, type Types } from 'mongoose';
import { withTransaction } from '../config/db.js';
import type { AuthPrincipal } from '../config/roles.js';
import { Appointment } from '../models/Appointment.js';
import {
  ClinicalNote,
  type ClinicalNoteDocument,
  type PrescriptionLine,
} from '../models/ClinicalNote.js';
import { Patient } from '../models/Patient.js';
import { User } from '../models/User.js';
import { Visit } from '../models/Visit.js';
import { emitAppointmentUpdated } from '../realtime/socketBus.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import { getISTDateKey } from '../utils/time.js';
import { serializeAppointments } from './appointment.service.js';
import { recordAudit } from './audit.service.js';
import {
  serializeClinicalNoteForViewer,
  type SerializedClinicalNote,
} from './clinicalNoteProjection.js';

function toClinicalNoteLike(doc: ClinicalNoteDocument) {
  return {
    id: doc.id,
    visitId: String(doc.visitId),
    patientId: String(doc.patientId),
    doctorId: String(doc.doctorId),
    diagnosis: doc.diagnosis,
    treatmentDone: doc.treatmentDone,
    prescription: doc.prescription,
    sharedNotes: doc.sharedNotes,
    privateNote: doc.privateNote,
    followUpDate: doc.followUpDate,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function getClinicalNoteByVisit(
  visitId: string,
  viewer: Pick<AuthPrincipal, 'id' | 'roles'>,
): Promise<SerializedClinicalNote | null> {
  const visit = await Visit.findById(visitId).select('_id date chiefComplaint type');
  if (!visit) {
    throw new NotFoundError('Visit not found');
  }

  const note = await ClinicalNote.findOne({ visitId: visit._id });
  if (!note) {
    return null;
  }

  const doctor = await User.findById(note.doctorId)
    .setOptions({ includeDeleted: true })
    .select('name');

  return serializeClinicalNoteForViewer(toClinicalNoteLike(note), viewer, {
    doctorName: doctor?.name ?? 'Clinic Doctor',
    visitDate: visit.date,
    chiefComplaint: visit.chiefComplaint ?? '',
    visitType: visit.type,
  });
}

export async function listClinicalNotesByPatient(
  patientId: string,
  viewer: Pick<AuthPrincipal, 'id' | 'roles'>,
): Promise<SerializedClinicalNote[]> {
  const patient = await Patient.findById(patientId).select('_id');
  if (!patient) {
    throw new NotFoundError('Patient not found');
  }

  const notes = await ClinicalNote.find({ patientId: patient._id }).sort({ createdAt: -1 });
  if (notes.length === 0) {
    return [];
  }

  const visitIds = Array.from(new Set(notes.map((n) => String(n.visitId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const doctorIds = Array.from(new Set(notes.map((n) => String(n.doctorId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );

  const [visits, doctors] = await Promise.all([
    Visit.find({ _id: { $in: visitIds } })
      .setOptions({ includeDeleted: true })
      .select('date chiefComplaint type checkInAt'),
    User.find({ _id: { $in: doctorIds } })
      .setOptions({ includeDeleted: true })
      .select('name'),
  ]);

  const visitMap = new Map(visits.map((v) => [v.id, v]));
  const doctorMap = new Map(doctors.map((d) => [d.id, d.name]));

  return notes
    .map((note) => {
      const visit = visitMap.get(String(note.visitId));
      const doctorName = doctorMap.get(String(note.doctorId)) ?? 'Clinic Doctor';
      return serializeClinicalNoteForViewer(toClinicalNoteLike(note), viewer, {
        doctorName,
        visitDate: visit?.checkInAt
          ? visit.checkInAt.toISOString()
          : visit?.date
            ? `${visit.date}T00:00:00.000Z`
            : note.createdAt.toISOString(),
        chiefComplaint: visit?.chiefComplaint ?? '',
        visitType: visit?.type ?? 'new',
      });
    })
    .filter((item): item is SerializedClinicalNote => item !== null);
}

async function syncAppointmentFromClinicalNote(params: {
  note: ClinicalNoteDocument;
  visit: {
    _id: Types.ObjectId;
    patientId: Types.ObjectId;
    doctorId: Types.ObjectId;
    chiefComplaint?: string;
  };
  actor: AuthPrincipal;
  auditMeta: { ip: string; userAgent?: string };
  session?: ClientSession;
}): Promise<{
  auditPayload?: Parameters<typeof recordAudit>[0];
  emitAppointmentDoc?: import('../models/Appointment.js').AppointmentDocument;
}> {
  const { note, visit, actor, auditMeta, session } = params;
  const actorObjectId = new mongoose.Types.ObjectId(actor.id);

  if (note.followUpDate) {
    const scheduledDateIST = getISTDateKey(note.followUpDate);
    const reasonText =
      note.diagnosis?.trim() || visit.chiefComplaint?.trim() || 'Follow-up consultation';

    const existing =
      (await Appointment.findOne(
        {
          sourceNoteId: note._id,
          status: { $in: ['Scheduled', 'Missed'] },
        },
        null,
        session ? { session } : undefined,
      )) ??
      (await Appointment.findOne(
        {
          sourceVisitId: visit._id,
          sourceNoteId: null,
          status: { $in: ['Scheduled', 'Missed'] },
        },
        null,
        session ? { session } : undefined,
      ));

    if (existing) {
      const duplicateOnDate = await Appointment.findOne(
        {
          _id: { $ne: existing._id },
          patientId: visit.patientId,
          doctorId: visit.doctorId,
          scheduledDateIST,
          status: 'Scheduled',
        },
        null,
        session ? { session } : undefined,
      ).select('_id');

      if (!duplicateOnDate) {
        existing.scheduledDateIST = scheduledDateIST;
        existing.status = 'Scheduled';
        existing.sourceNoteId = note._id;
        existing.sourceVisitId = visit._id;
        if (!existing.reason || note.diagnosis?.trim()) {
          existing.reason = reasonText;
        }
        existing.updatedBy = actorObjectId;
        await existing.save(session ? { session } : undefined);
        return {
          auditPayload: {
            actorId: actor.id,
            actorRoles: actor.roles,
            action: 'appointment.update',
            entity: 'Appointment',
            entityId: existing.id,
            diff: {
              fieldsUpdated: ['scheduledDateIST', 'status'],
              status: existing.status,
              scheduledDateIST: existing.scheduledDateIST,
              syncedFromNoteId: note.id,
            },
            ip: auditMeta.ip,
            userAgent: auditMeta.userAgent,
          },
          emitAppointmentDoc: existing,
        };
      }
      return {};
    }

    const alreadyScheduled = await Appointment.findOne(
      {
        patientId: visit.patientId,
        doctorId: visit.doctorId,
        scheduledDateIST,
        status: 'Scheduled',
      },
      null,
      session ? { session } : undefined,
    ).select('_id');

    if (!alreadyScheduled) {
      const [created] = await Appointment.create(
        [
          {
            patientId: visit.patientId,
            doctorId: visit.doctorId,
            scheduledDateIST,
            visitType: 'follow-up',
            reason: reasonText,
            notes: '',
            status: 'Scheduled',
            sourceVisitId: visit._id,
            sourceNoteId: note._id,
            createdBy: actorObjectId,
            updatedBy: actorObjectId,
          },
        ],
        session ? { session } : undefined,
      );
      return {
        auditPayload: {
          actorId: actor.id,
          actorRoles: actor.roles,
          action: 'appointment.create',
          entity: 'Appointment',
          entityId: created!.id,
          diff: {
            patientId: String(visit.patientId),
            doctorId: String(visit.doctorId),
            scheduledDateIST: created!.scheduledDateIST,
            visitType: created!.visitType,
            sourceNoteId: note.id,
          },
          ip: auditMeta.ip,
          userAgent: auditMeta.userAgent,
        },
        emitAppointmentDoc: created!,
      };
    }
    return {};
  }

  const linkedScheduled = await Appointment.findOne(
    {
      sourceNoteId: note._id,
      status: { $in: ['Scheduled', 'Missed'] },
    },
    null,
    session ? { session } : undefined,
  );
  if (linkedScheduled) {
    linkedScheduled.status = 'Cancelled';
    linkedScheduled.cancelledReason = 'Follow-up date cleared from consultation note';
    linkedScheduled.updatedBy = actorObjectId;
    await linkedScheduled.save(session ? { session } : undefined);
    return {
      auditPayload: {
        actorId: actor.id,
        actorRoles: actor.roles,
        action: 'appointment.update',
        entity: 'Appointment',
        entityId: linkedScheduled.id,
        diff: {
          fieldsUpdated: ['status', 'cancelledReason'],
          status: linkedScheduled.status,
          scheduledDateIST: linkedScheduled.scheduledDateIST,
          syncedFromNoteId: note.id,
        },
        ip: auditMeta.ip,
        userAgent: auditMeta.userAgent,
      },
      emitAppointmentDoc: linkedScheduled,
    };
  }
  return {};
}

export async function createClinicalNote(
  input: {
    visitId: string;
    diagnosis?: string;
    treatmentDone?: string;
    prescription?: PrescriptionLine[];
    sharedNotes?: string;
    privateNote?: string;
    followUpDate?: Date | null;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedClinicalNote> {
  const { visit, note, syncResult } = await withTransaction(async (session) => {
    const foundVisit = await Visit.findById(input.visitId, null, { session }).select(
      '_id patientId doctorId date chiefComplaint type',
    );
    if (!foundVisit) {
      throw new NotFoundError('Visit not found');
    }

    if (!actor.roles.includes('admin') && String(foundVisit.doctorId) !== actor.id) {
      throw new ForbiddenError('Doctors can only write clinical notes for their own visits');
    }

    const existing = await ClinicalNote.findOne({ visitId: foundVisit._id }, null, {
      session,
    }).select('_id');
    if (existing) {
      throw new ConflictError(
        'Clinical note already exists for this visit',
        { existingId: existing.id },
        'CLINICAL_NOTE_EXISTS',
      );
    }

    const [createdNote] = await ClinicalNote.create(
      [
        {
          visitId: foundVisit._id,
          patientId: foundVisit.patientId,
          doctorId: new mongoose.Types.ObjectId(actor.id) as Types.ObjectId,
          diagnosis: input.diagnosis?.trim() || undefined,
          treatmentDone: input.treatmentDone?.trim() || undefined,
          prescription: input.prescription ?? [],
          sharedNotes: input.sharedNotes?.trim() || undefined,
          privateNote: input.privateNote?.trim() || undefined,
          followUpDate: input.followUpDate ?? undefined,
        },
      ],
      { session },
    );

    const syncRes = createdNote!.followUpDate
      ? await syncAppointmentFromClinicalNote({
          note: createdNote!,
          visit: {
            _id: foundVisit._id,
            patientId: foundVisit.patientId,
            doctorId: foundVisit.doctorId,
            chiefComplaint: foundVisit.chiefComplaint,
          },
          actor,
          auditMeta,
          session,
        })
      : {};

    return { visit: foundVisit, note: createdNote!, syncResult: syncRes };
  });

  if (syncResult.auditPayload) {
    await recordAudit(syncResult.auditPayload);
  }
  if (syncResult.emitAppointmentDoc) {
    const [serializedAppt] = await serializeAppointments([syncResult.emitAppointmentDoc]);
    if (serializedAppt) emitAppointmentUpdated(serializedAppt);
  }

  const doctor = await User.findById(note.doctorId).select('name');

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'clinical_note.create',
    entity: 'ClinicalNote',
    entityId: note.id,
    diff: {
      visitId: visit.id,
      patientId: String(visit.patientId),
      prescriptionCount: note.prescription.length,
      hasPrivateNote: Boolean(note.privateNote),
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  return serializeClinicalNoteForViewer(toClinicalNoteLike(note), actor, {
    doctorName: doctor?.name ?? 'Clinic Doctor',
    visitDate: visit.date,
    chiefComplaint: visit.chiefComplaint ?? '',
    visitType: visit.type,
  })!;
}

export async function updateClinicalNote(
  noteId: string,
  input: {
    diagnosis?: string | null;
    treatmentDone?: string | null;
    prescription?: PrescriptionLine[];
    sharedNotes?: string | null;
    privateNote?: string | null;
    followUpDate?: Date | null;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedClinicalNote> {
  const note = await ClinicalNote.findById(noteId);
  if (!note) {
    throw new NotFoundError('Clinical note not found');
  }

  const isAuthor = String(note.doctorId) === actor.id;
  if (!actor.roles.includes('admin') && !isAuthor) {
    throw new ForbiddenError('You can only update your own clinical notes');
  }

  if (input.privateNote !== undefined && !isAuthor) {
    throw new ForbiddenError('Only the authoring doctor can modify the private note');
  }

  const previousFollowUpKey = note.followUpDate ? getISTDateKey(note.followUpDate) : null;
  const fieldsUpdated: string[] = [];

  if (input.diagnosis !== undefined) {
    note.diagnosis =
      input.diagnosis === null || input.diagnosis === '' ? undefined : input.diagnosis;
    fieldsUpdated.push('diagnosis');
  }
  if (input.treatmentDone !== undefined) {
    note.treatmentDone =
      input.treatmentDone === null || input.treatmentDone === '' ? undefined : input.treatmentDone;
    fieldsUpdated.push('treatmentDone');
  }
  if (input.prescription !== undefined) {
    note.prescription = input.prescription;
    fieldsUpdated.push('prescription');
  }
  if (input.sharedNotes !== undefined) {
    note.sharedNotes =
      input.sharedNotes === null || input.sharedNotes === '' ? undefined : input.sharedNotes;
    fieldsUpdated.push('sharedNotes');
  }
  if (input.privateNote !== undefined) {
    note.privateNote =
      input.privateNote === null || input.privateNote === '' ? undefined : input.privateNote;
    fieldsUpdated.push('privateNote');
  }
  if (input.followUpDate !== undefined) {
    note.followUpDate = input.followUpDate === null ? undefined : input.followUpDate;
    fieldsUpdated.push('followUpDate');
  }

  await note.save();
  const nextFollowUpKey = note.followUpDate ? getISTDateKey(note.followUpDate) : null;
  const followUpChanged =
    input.followUpDate !== undefined && previousFollowUpKey !== nextFollowUpKey;

  const [visit, doctor] = await Promise.all([
    Visit.findById(note.visitId)
      .setOptions({ includeDeleted: true })
      .select('patientId doctorId date chiefComplaint type'),
    User.findById(note.doctorId).setOptions({ includeDeleted: true }).select('name'),
  ]);

  if (followUpChanged && visit) {
    const syncRes = await syncAppointmentFromClinicalNote({
      note,
      visit: {
        _id: visit._id,
        patientId: visit.patientId,
        doctorId: visit.doctorId,
        chiefComplaint: visit.chiefComplaint,
      },
      actor,
      auditMeta,
    });
    if (syncRes.auditPayload) {
      await recordAudit(syncRes.auditPayload);
    }
    if (syncRes.emitAppointmentDoc) {
      const [serializedAppt] = await serializeAppointments([syncRes.emitAppointmentDoc]);
      if (serializedAppt) emitAppointmentUpdated(serializedAppt);
    }
  }

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'clinical_note.update',
    entity: 'ClinicalNote',
    entityId: note.id,
    diff: {
      visitId: String(note.visitId),
      fieldsUpdated,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  return serializeClinicalNoteForViewer(toClinicalNoteLike(note), actor, {
    doctorName: doctor?.name ?? 'Clinic Doctor',
    visitDate: visit?.date,
    chiefComplaint: visit?.chiefComplaint ?? '',
    visitType: visit?.type,
  })!;
}
