export type PatientGender = 'male' | 'female' | 'other';
export type PrescribedBy = 'this_clinic' | 'other_doctor' | 'self';
export type PatientBadge = 'NEW' | 'RETURNING';
export type AttachmentKind = 'report' | 'xray' | 'photo' | 'consent';

export interface OtherMedicationItem {
  id: string;
  name: string;
  dose: string;
  prescribedBy: PrescribedBy;
  since: string;
  active: boolean;
  updatedAt: string;
}

export interface OtherTreatmentItem {
  id: string;
  description: string;
  provider: string;
  prescribedBy: PrescribedBy;
  since: string;
  active: boolean;
  updatedAt: string;
}

export interface PatientRecord {
  id: string;
  uhid: string;
  name: string;
  gender: PatientGender;
  dob: string | null;
  ageYears: number | null;
  displayAgeYears: number | null;
  mobile: string;
  altMobile: string;
  email: string;
  address: {
    line: string;
    city: string;
    pin: string;
  };
  bloodGroup: string;
  emergencyContact: {
    name: string;
    relation: string;
    mobile: string;
  };
  referredBy: string;
  idProof: {
    type: string;
    last4: string;
  } | null;
  photoUrl: string | null;
  allergies: string[];
  chronicConditions: string[];
  otherMedications: OtherMedicationItem[];
  otherTreatments: OtherTreatmentItem[];
  consent: {
    given: boolean;
    givenAt: string;
    recordedBy: string;
  };
  initialChiefComplaint: string;
  createdAt: string;
  updatedAt: string;
}

export interface PatientSearchItem extends PatientRecord {
  visitCount: number;
  statusBadge: PatientBadge;
  lastVisitDate: string | null;
  lastDoctorName: string | null;
  totalBilledPaise?: number;
  totalPaidPaise?: number;
  outstandingBalancePaise: number;
}

export interface PatientSummary {
  statusBadge: PatientBadge;
  firstVisitDate: string | null;
  lastVisitDate: string | null;
  visitCount: number;
  lastDoctor: {
    id: string;
    name: string;
    speciality: string;
  } | null;
  activeTreatmentPlans: Array<{
    id: string;
    title: string;
    estimatedTotalPaise: number;
    status: string;
    doctorName: string;
  }>;
  totalBilledPaise?: number;
  totalPaidPaise?: number;
  outstandingBalancePaise: number;
  historyTimeline: Array<{
    visitId: string;
    date: string;
    doctorId: string;
    doctorName: string;
    type: string;
    chiefComplaint: string;
    diagnosis: string;
    treatmentDone: string;
    medicines: string[];
  }>;
}

export interface AttachmentItem {
  id: string;
  patientId: string;
  visitId: string | null;
  kind: AttachmentKind;
  title: string;
  originalName: string;
  mime: string;
  size: number;
  url: string;
  createdAt: string;
}

export interface DuplicateMatch {
  id: string;
  uhid: string;
  name: string;
  gender: string;
  dob: string | null;
  ageYears: number | null;
  displayAgeYears: number | null;
  mobile: string;
  reasons: Array<'exact_mobile_name_dob' | 'mobile' | 'name_dob'>;
}
