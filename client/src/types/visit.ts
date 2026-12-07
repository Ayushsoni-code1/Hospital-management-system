import type { PatientBadge } from './patient';

export const VISIT_STATUSES = [
  'Expected',
  'Arrived',
  'Waiting',
  'On Hold',
  'In Consultation',
  'Completed',
  'Cancelled',
  'No-show',
] as const;

export type VisitStatus = (typeof VISIT_STATUSES)[number];
export type VisitType = 'new' | 'follow-up';

export const HOLD_REASON_QUICK_PICKS = [
  'stepped out',
  'awaiting report',
  'payment pending',
  'doctor asked',
  'other',
] as const;

export interface VisitStatusHistoryItem {
  from: VisitStatus | null;
  to: VisitStatus;
  by: string | null;
  byName: string;
  at: string;
  reason: string;
}

export interface VisitVitals {
  tempC?: number;
  bpSystolic?: number;
  bpDiastolic?: number;
  pulseBpm?: number;
  spo2Pct?: number;
  weightKg?: number;
  heightCm?: number;
}

export interface VisitRecord {
  id: string;
  patientId: string;
  doctorId: string;
  date: string;
  token: number | null;
  type: VisitType;
  chiefComplaint: string;
  status: VisitStatus;
  holdReason: string;
  statusHistory: VisitStatusHistoryItem[];
  checkInAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  waitingAccumulatedMs: number;
  waitingSince: string | null;
  needsReview: boolean;
  reviewReason: string;
  vitals?: VisitVitals | null;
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

export interface VisitQueueResponse {
  date: string;
  visits: VisitRecord[];
  flaggedVisits: VisitRecord[];
}
