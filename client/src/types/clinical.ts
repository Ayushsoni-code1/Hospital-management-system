export interface PrescriptionLine {
  drug: string;
  dose: string;
  frequency: string;
  duration: string;
  instructions?: string;
}

export interface ClinicalNoteRecord {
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
  prescription: PrescriptionLine[];
  sharedNotes: string;
  followUpDate: string | null;
  privateNote?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type TreatmentPlanStatus = 'planned' | 'active' | 'in_progress' | 'completed' | 'cancelled';

export interface TreatmentPlanRecord {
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
