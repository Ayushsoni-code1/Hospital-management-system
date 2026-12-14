import type { PatientBadge } from './patient';
import type { VisitType } from './visit';

export type AppointmentStatus = 'Scheduled' | 'Checked In' | 'Completed' | 'Missed' | 'Cancelled';

export type AppointmentBucket = 'overdue' | 'today' | 'upcoming' | 'closed';
export type AppointmentFilterBucket =
  'all' | 'active' | 'overdue' | 'today' | 'upcoming' | 'closed';

export interface AppointmentRecord {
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

export interface AppointmentCounts {
  overdue: number;
  today: number;
  upcoming: number;
  closed: number;
  activeTotal: number;
}

export interface AppointmentListResponse {
  todayIST: string;
  appointments: AppointmentRecord[];
  counts: AppointmentCounts;
}
