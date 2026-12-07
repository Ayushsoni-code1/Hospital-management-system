import mongoose, { type Types } from 'mongoose';
import type { AuthPrincipal } from '../config/roles.js';
import {
  ClinicalNote,
  type ClinicalNoteDocument,
  type PrescriptionLine,
} from '../models/ClinicalNote.js';
import { Patient } from '../models/Patient.js';
import { User } from '../models/User.js';
import { Visit } from '../models/Visit.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';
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
  const visit = await Visit.findById(input.visitId).select(
    '_id patientId doctorId date chiefComplaint type',
  );
  if (!visit) {
    throw new NotFoundError('Visit not found');
  }

  if (!actor.roles.includes('admin') && String(visit.doctorId) !== actor.id) {
    throw new ForbiddenError('Doctors can only write clinical notes for their own visits');
  }

  const existing = await ClinicalNote.findOne({ visitId: visit._id }).select('_id');
  if (existing) {
    throw new ConflictError(
      'Clinical note already exists for this visit',
      { existingId: existing.id },
      'CLINICAL_NOTE_EXISTS',
    );
  }

  const note = await ClinicalNote.create({
    visitId: visit._id,
    patientId: visit.patientId,
    doctorId: new mongoose.Types.ObjectId(actor.id) as Types.ObjectId,
    diagnosis: input.diagnosis?.trim() || undefined,
    treatmentDone: input.treatmentDone?.trim() || undefined,
    prescription: input.prescription ?? [],
    sharedNotes: input.sharedNotes?.trim() || undefined,
    privateNote: input.privateNote?.trim() || undefined,
    followUpDate: input.followUpDate ?? undefined,
  });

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

  const [visit, doctor] = await Promise.all([
    Visit.findById(note.visitId)
      .setOptions({ includeDeleted: true })
      .select('date chiefComplaint type'),
    User.findById(note.doctorId).setOptions({ includeDeleted: true }).select('name'),
  ]);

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
