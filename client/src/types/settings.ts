export interface PublicClinicSettings {
  name: string;
  logoUrl: string | null;
  showcasePublic: boolean;
}

export interface ClinicSettings {
  id: string;
  name: string;
  address: string;
  phone: string;
  registrationNo: string;
  gstin: string;
  invoicePrefix: string;
  receiptPrefix: string;
  singleConsultationPerDoctor: boolean;
  showcasePublic: boolean;
  logoUrl: string | null;
  stampUrl: string | null;
  updatedAt: string;
}

export interface AuditLogEntry {
  _id: string;
  actorId?: {
    _id: string;
    name: string;
    email: string;
    roles: string[];
  } | null;
  actorRoles: string[];
  action: string;
  entity: string;
  entityId?: string;
  diff?: Record<string, unknown>;
  ip: string;
  at: string;
}
