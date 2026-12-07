import { canReadPrivateNote, type AuthPrincipal } from '../config/roles.js';

export interface ClinicalNoteLike {
  id?: string;
  _id?: unknown;
  visitId: string;
  patientId: string;
  doctorId: string;
  diagnosis?: string;
  treatmentDone?: string;
  prescription?: Array<{
    drug: string;
    dose: string;
    frequency: string;
    duration: string;
    instructions?: string;
  }>;
  sharedNotes?: string;
  privateNote?: string;
  followUpDate?: Date | string;
}

export function projectClinicalNoteForViewer(
  note: ClinicalNoteLike,
  viewer: Pick<AuthPrincipal, 'id' | 'roles'>,
) {
  if (!viewer.roles.includes('doctor') && !viewer.roles.includes('admin')) {
    return null;
  }

  const base = {
    id: note.id ?? String(note._id ?? ''),
    visitId: note.visitId,
    patientId: note.patientId,
    doctorId: note.doctorId,
    diagnosis: note.diagnosis,
    treatmentDone: note.treatmentDone,
    prescription: note.prescription ?? [],
    sharedNotes: note.sharedNotes,
    followUpDate: note.followUpDate,
  };

  if (canReadPrivateNote(viewer, note.doctorId)) {
    return {
      ...base,
      privateNote: note.privateNote,
    };
  }

  return base;
}

export interface SerializedClinicalNote {
  id: string;
  visitId: string;
  patientId: string;
  doctorId: string;
  doctorName?: string;
  visitDate?: string;
  chiefComplaint?: string;
  visitType?: string;
  diagnosis: string;
  treatmentDone: string;
  prescription: Array<{
    drug: string;
    dose: string;
    frequency: string;
    duration: string;
    instructions: string;
  }>;
  sharedNotes: string;
  followUpDate: string | null;
  privateNote?: string;
  createdAt?: string;
  updatedAt?: string;
}

export function serializeClinicalNoteForViewer(
  note: ClinicalNoteLike & {
    createdAt?: Date | string;
    updatedAt?: Date | string;
  },
  viewer: Pick<AuthPrincipal, 'id' | 'roles'>,
  extras?: {
    doctorName?: string;
    visitDate?: string;
    chiefComplaint?: string;
    visitType?: string;
  },
): SerializedClinicalNote | null {
  const projected = projectClinicalNoteForViewer(note, viewer);
  if (!projected) {
    return null;
  }

  const followUpIso =
    projected.followUpDate instanceof Date
      ? projected.followUpDate.toISOString()
      : typeof projected.followUpDate === 'string' && projected.followUpDate
        ? new Date(projected.followUpDate).toISOString()
        : null;

  const base: SerializedClinicalNote = {
    id: projected.id,
    visitId: projected.visitId,
    patientId: projected.patientId,
    doctorId: projected.doctorId,
    ...(extras?.doctorName !== undefined ? { doctorName: extras.doctorName } : {}),
    ...(extras?.visitDate !== undefined ? { visitDate: extras.visitDate } : {}),
    ...(extras?.chiefComplaint !== undefined ? { chiefComplaint: extras.chiefComplaint } : {}),
    ...(extras?.visitType !== undefined ? { visitType: extras.visitType } : {}),
    diagnosis: projected.diagnosis ?? '',
    treatmentDone: projected.treatmentDone ?? '',
    prescription: (projected.prescription ?? []).map((line) => ({
      drug: line.drug,
      dose: line.dose ?? '',
      frequency: line.frequency ?? '',
      duration: line.duration ?? '',
      instructions: line.instructions ?? '',
    })),
    sharedNotes: projected.sharedNotes ?? '',
    followUpDate: followUpIso,
    ...(note.createdAt
      ? {
          createdAt: note.createdAt instanceof Date ? note.createdAt.toISOString() : note.createdAt,
        }
      : {}),
    ...(note.updatedAt
      ? {
          updatedAt: note.updatedAt instanceof Date ? note.updatedAt.toISOString() : note.updatedAt,
        }
      : {}),
  };

  if ('privateNote' in projected) {
    base.privateNote = projected.privateNote ?? '';
  }

  return base;
}
