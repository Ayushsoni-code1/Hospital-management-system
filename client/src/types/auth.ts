export type Role = 'receptionist' | 'doctor' | 'admin';

export interface DoctorProfile {
  speciality?: string;
  registrationNo?: string;
  signatureKey?: string;
  allowSignatureOnBills: boolean;
  hasSignature?: boolean;
  signatureUrl?: string | null;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  mobile: string;
  roles: Role[];
  doctorProfile: DoctorProfile | null;
  isActive: boolean;
  lastLoginAt: string | null;
}

export interface DoctorSummary {
  id: string;
  name: string;
  roles: Role[];
  doctorProfile: {
    speciality: string;
    registrationNo: string;
    allowSignatureOnBills: boolean;
    hasSignature?: boolean;
  };
}
