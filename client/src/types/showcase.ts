export type ShowcaseStatus = 'Draft' | 'Pending approval' | 'Published' | 'Unpublished';
export type ShowcaseImageKind = 'before' | 'after';

export interface ShowcaseImage {
  id: string;
  url: string;
  caption: string;
  alt: string;
  kind: ShowcaseImageKind;
}

export interface PublicShowcaseCase {
  id: string;
  title: string;
  tags: string[];
  story: {
    problem: string;
    treatment: string;
    outcome: string;
  };
  durationText: string;
  ageBand: string | null;
  gender: 'male' | 'female' | 'other' | null;
  doctorName: string;
  doctorSpeciality: string;
  images: ShowcaseImage[];
  publishedAt: string | null;
}

export interface StaffShowcaseCase extends PublicShowcaseCase {
  doctorId: string;
  identifiersRemoved: boolean;
  consent: {
    obtained: boolean;
    date: string | null;
    recordedBy: string;
    fileUrl: string | null;
    withdrawnAt: string | null;
    withdrawalReason: string;
  };
  status: ShowcaseStatus;
  submittedAt: string | null;
  approvedBy: { id: string; name: string } | null;
  approvedAt: string | null;
  unpublishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KioskTokenRecord {
  id: string;
  label: string;
  createdBy: { id: string; name: string };
  createdAt: string;
  revokedAt: string | null;
  isActive: boolean;
}

export interface DailyCollectionDay {
  dateIST: string;
  totalPaise: number;
  paymentCount: number;
  reversalCount: number;
  byMode: Record<'cash' | 'upi' | 'card' | 'bank_transfer' | 'cheque', number>;
}

export interface DailyCollectionReport {
  fromIST: string;
  toIST: string;
  summary: {
    totalPaise: number;
    paymentCount: number;
    reversalCount: number;
    byMode: Record<'cash' | 'upi' | 'card' | 'bank_transfer' | 'cheque', number>;
  };
  days: DailyCollectionDay[];
}

export interface DuesReport {
  dateIST: string;
  totalOutstandingPaise: number;
  unpaidInvoiceCount: number;
  overdueInstallmentCount: number;
  overdueTotalPaise: number;
  patientsWithDues: Array<{
    patientId: string;
    uhid: string;
    name: string;
    mobile: string;
    invoiceCount: number;
    totalBilledPaise: number;
    totalPaidPaise: number;
    balancePaise: number;
    oldestInvoiceDateIST: string;
  }>;
  overdueInstallments: Array<{
    installmentPlanId: string;
    scheduleItemId: string;
    sequence: number;
    dueDateIST: string;
    daysOverdue: number;
    amountPaise: number;
    paidPaise: number;
    remainingPaise: number;
    invoiceId: string;
    invoiceRef: string;
    patientId: string;
    patientName: string;
    patientUhid: string;
    patientMobile: string;
  }>;
}

export interface PatientCountsReport {
  fromIST: string;
  toIST: string;
  totalPatients: number;
  newRegistrationsInRange: number;
  totalVisitsInRange: number;
  byStatus: Record<string, number>;
  byType: {
    new: number;
    'follow-up': number;
  };
  byDoctor: Array<{
    doctorId: string;
    doctorName: string;
    totalVisits: number;
    completedVisits: number;
  }>;
  days: Array<{
    dateIST: string;
    registrations: number;
    totalVisits: number;
    completedVisits: number;
    newVisits: number;
    followUpVisits: number;
  }>;
}
