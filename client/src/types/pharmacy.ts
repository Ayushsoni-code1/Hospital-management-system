import type { InvoiceRecord, PaymentMode, PaymentRecord } from './billing';

export const MEDICINE_UNITS = [
  'tablet',
  'capsule',
  'strip',
  'bottle',
  'syrup',
  'vial',
  'tube',
  'sachet',
  'drop',
  'inhaler',
  'other',
] as const;

export type MedicineUnit = (typeof MEDICINE_UNITS)[number];

export type DispenseStatus = 'dispensed' | 'cancelled';

export interface MedicineRecord {
  id: string;
  name: string;
  genericName: string;
  batchNo: string;
  expiryDate: string | null;
  expiryDateIST: string | null;
  unit: MedicineUnit;
  stockQty: number;
  reorderLevel: number;
  mrpPaise: number;
  taxPct: number;
  isActive: boolean;
  isLowStock: boolean;
  isExpired: boolean;
  isExpiringSoon: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DispensePrescriptionLine {
  drug: string;
  dose: string;
  frequency: string;
  duration: string;
  instructions?: string;
  matchedMedicine: MedicineRecord | null;
}

export interface DispensePrescriptionSuggestion {
  visitId: string;
  visitDate: string;
  doctorId: string;
  doctorName: string;
  lines: DispensePrescriptionLine[];
}

export interface MedicineDispenseItemRecord {
  medicineId: string | null;
  name: string;
  batchNo: string;
  expiryDateIST: string | null;
  unit: MedicineUnit | null;
  quantity: number;
  unitPricePaise: number;
  discountPaise: number;
  taxPct: number;
  taxPaise: number;
  amountPaise: number;
}

export interface MedicineDispenseRecord {
  id: string;
  dispenseNo: string;
  financialYear: string;
  patientId: string;
  visitId: string | null;
  doctorId: string | null;
  invoiceId: string;
  invoiceRef: string;
  invoiceStatus: string;
  paymentStatus: string;
  items: MedicineDispenseItemRecord[];
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  status: DispenseStatus;
  notes: string;
  dispensedBy: {
    id: string;
    name: string;
  };
  patient: {
    id: string;
    uhid: string;
    name: string;
    mobile: string;
  };
  doctor: {
    id: string;
    name: string;
  } | null;
  dispensedAt: string;
  dispensedDateIST: string;
  cancelledAt: string | null;
  cancelReason: string;
  createdAt: string;
}

export interface DispenseSummaryResponse {
  dateIST: string;
  todayDispenseCount: number;
  todaySalesPaise: number;
  activeMedicineCount: number;
  lowStockCount: number;
  expiredCount: number;
  expiringSoonCount: number;
}

export interface CreateDispensePayload {
  patientId: string;
  visitId?: string;
  doctorId?: string;
  items: Array<{
    medicineId?: string;
    name?: string;
    quantity: number;
    ratePaise?: number;
    discountPaise?: number;
    taxPct?: number;
  }>;
  invoiceDiscountPaise?: number;
  notes?: string;
  finalizeInvoice?: boolean;
  payment?: {
    amountPaise: number;
    mode: PaymentMode;
    reference?: string;
    note?: string;
  };
}

export interface CreateDispenseResponse {
  dispense: MedicineDispenseRecord;
  invoice: InvoiceRecord;
  payment: PaymentRecord | null;
  verificationPath: string | null;
  qrDataUrl: string | null;
}
