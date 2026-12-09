export type PaymentMode = 'cash' | 'upi' | 'card' | 'bank_transfer' | 'cheque';
export type ReversalRequestStatus = 'none' | 'pending' | 'approved' | 'rejected';
export type InvoiceStatus = 'draft' | 'finalized' | 'cancelled';
export type InvoiceKind = 'invoice' | 'credit_note';
export type PaymentLabelStatus = 'PAID' | 'PARTLY PAID' | 'DUE';
export type InstallmentFrequency = 'weekly' | 'monthly' | 'custom';
export type InstallmentItemStatus = 'Pending' | 'Partial' | 'Paid' | 'Overdue';

export interface ServiceRecord {
  id: string;
  name: string;
  category: string;
  defaultPricePaise: number;
  taxPct: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceItemRecord {
  serviceId: string | null;
  description: string;
  quantity: number;
  ratePaise: number;
  discountPaise: number;
  taxPct: number;
  taxPaise: number;
  amountPaise: number;
}

export interface InvoiceSnapshotRecord {
  clinic: {
    name: string;
    address: string;
    phone: string;
    registrationNo: string;
    gstin: string;
    logoUrl: string | null;
    stampUrl: string | null;
  };
  doctor: {
    id: string;
    name: string;
    speciality: string;
    registrationNo: string;
    signatureUrl: string | null;
    allowSignatureOnBills: boolean;
  } | null;
  patient: {
    name: string;
    uhid: string;
    ageYears: number | null;
    gender: string;
    mobile: string;
  };
}

export interface InvoiceRecord {
  id: string;
  kind?: InvoiceKind;
  invoiceNo: string | null;
  invoiceRef: string;
  financialYear: string;
  patientId: string;
  visitId: string | null;
  planId: string | null;
  doctorId: string | null;
  items: InvoiceItemRecord[];
  subtotalPaise: number;
  invoiceDiscountPaise?: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  totalInWords?: string;
  paidPaise: number;
  balancePaise: number;
  paymentStatus: PaymentLabelStatus;
  notes: string;
  status: InvoiceStatus;
  finalizedAt: string | null;
  verificationToken?: string | null;
  pdfPrintCount?: number;
  hasInstallmentPlan: boolean;
  hasCreditNote?: boolean;
  creditNoteId?: string | null;
  creditNoteNo?: string | null;
  creditNoteForInvoiceId?: string | null;
  creditNoteForInvoiceNo?: string | null;
  creditNoteReason?: string;
  replacesInvoiceId?: string | null;
  snapshot?: InvoiceSnapshotRecord | null;
  patient: {
    id: string;
    uhid: string;
    name: string;
    mobile: string;
    ageYears?: number | null;
    gender?: string;
  };
  doctor: {
    id: string;
    name: string;
    registrationNo?: string;
    allowSignatureOnBills?: boolean;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceDetailResponse {
  invoice: InvoiceRecord;
  payments: PaymentRecord[];
  installmentPlan: InstallmentPlanRecord | null;
  verificationPath: string | null;
  qrDataUrl: string | null;
}

export interface InvoiceVerificationResponse {
  verified: true;
  kind: InvoiceKind;
  invoiceNo: string;
  dateIST: string;
  finalizedAt: string;
  totalPaise: number;
  clinicName: string;
}

export interface PaymentRecord {
  id: string;
  receiptNo: string;
  financialYear: string;
  invoiceId: string;
  invoiceRef: string;
  patientId: string;
  patient: {
    id: string;
    uhid: string;
    name: string;
    mobile: string;
  };
  amountPaise: number;
  mode: PaymentMode;
  reference: string;
  note: string;
  receivedBy: {
    id: string;
    name: string;
  };
  paidAt: string;
  paidDateIST: string;
  reversalOf: string | null;
  isReversal: boolean;
  isReversed: boolean;
  reversedByPaymentId: string | null;
  reversalReason: string;
  approvedBy: { id: string; name: string } | null;
  reversalRequestStatus: ReversalRequestStatus;
  reversalRequestedByName: string | null;
  reversalRequestedAt: string | null;
  reversalRequestReason: string;
  reversalRejectionReason: string;
  receiptPdfUrl: string | null;
  createdAt: string;
}

export interface InstallmentScheduleItemRecord {
  id: string;
  sequence: number;
  dueDate: string;
  dueDateIST: string;
  amountPaise: number;
  paidPaise: number;
  remainingPaise: number;
  status: InstallmentItemStatus;
}

export interface InstallmentPlanRecord {
  id: string;
  invoiceId: string;
  invoiceRef: string;
  invoiceTotalPaise: number;
  invoicePaidPaise: number;
  invoiceBalancePaise: number;
  patientId: string;
  patient: {
    id: string;
    uhid: string;
    name: string;
    mobile: string;
  };
  totalPaise: number;
  downPaymentPaise: number;
  frequency: InstallmentFrequency;
  schedule: InstallmentScheduleItemRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface PaymentsSummaryResponse {
  dateIST: string;
  todayTotalPaise: number;
  todayCount: number;
  todayReversalCount: number;
  byMode: Record<PaymentMode, number>;
  totalOutstandingPaise: number;
  pendingReversalCount: number;
}

export interface OverdueInstallmentEntry {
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
}
