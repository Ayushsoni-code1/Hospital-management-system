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
