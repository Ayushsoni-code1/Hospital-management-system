import crypto from 'node:crypto';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import QRCode from 'qrcode';
import { withTransaction } from '../config/db.js';
import { env } from '../config/env.js';
import type { AuthPrincipal } from '../config/roles.js';
import { ClinicSettings } from '../models/ClinicSettings.js';
import { Counter, nextSequence } from '../models/Counter.js';
import {
  InstallmentPlan,
  type InstallmentFrequency,
  type InstallmentItemStatus,
  type InstallmentPlanDocument,
} from '../models/InstallmentPlan.js';
import {
  Invoice,
  type InvoiceDocument,
  type InvoiceFrozenSnapshot,
  type InvoiceKind,
  type InvoiceStatus,
} from '../models/Invoice.js';
import {
  Payment,
  type PaymentDocument,
  type PaymentMode,
  type ReversalRequestStatus,
} from '../models/Payment.js';
import { Patient, type PatientDocument } from '../models/Patient.js';
import { MedicineDispense } from '../models/MedicineDispense.js';
import { Service } from '../models/Service.js';
import { TreatmentPlan } from '../models/TreatmentPlan.js';
import { User, type UserDocument } from '../models/User.js';
import { Visit } from '../models/Visit.js';
import { markSoftDeleted } from '../models/plugins/softDelete.js';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import {
  computeInvoiceTotals,
  formatINR,
  paiseToIndianWords,
  type InvoiceItemInput,
} from '../utils/money.js';
import {
  addISTDays,
  addISTMonths,
  diffISTDays,
  formatDateDDMMYYYY,
  getFinancialYear,
  getISTDateKey,
  istDateKeyToDate,
} from '../utils/time.js';
import { recordAudit } from './audit.service.js';
import { computeDisplayAgeYears } from './patient.service.js';
import {
  generateInvoicePdf,
  generatePaymentReceiptPdf,
  type InvoicePdfInput,
  type ReceiptPdfInput,
} from './pdf.service.js';
import { ensureDefaultClinicSettings } from './seed.service.js';
import {
  createSignedReadUrl,
  readStoredObject,
  saveGeneratedPdfBuffer,
} from './storage.service.js';

export type PaymentLabelStatus = 'PAID' | 'PARTLY PAID' | 'DUE';

export interface SerializedInvoiceItem {
  serviceId: string | null;
  medicineId: string | null;
  description: string;
  quantity: number;
  ratePaise: number;
  discountPaise: number;
  taxPct: number;
  taxPaise: number;
  amountPaise: number;
}

export interface SerializedInvoiceSnapshot {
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

export interface SerializedInvoice {
  id: string;
  kind: InvoiceKind;
  invoiceNo: string | null;
  invoiceRef: string;
  financialYear: string;
  patientId: string;
  visitId: string | null;
  planId: string | null;
  dispenseId: string | null;
  doctorId: string | null;
  items: SerializedInvoiceItem[];
  subtotalPaise: number;
  invoiceDiscountPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  totalInWords: string;
  paidPaise: number;
  balancePaise: number;
  paymentStatus: PaymentLabelStatus;
  notes: string;
  status: InvoiceStatus;
  finalizedAt: string | null;
  verificationToken: string | null;
  pdfPrintCount: number;
  hasInstallmentPlan: boolean;
  hasCreditNote: boolean;
  creditNoteId: string | null;
  creditNoteNo: string | null;
  creditNoteForInvoiceId: string | null;
  creditNoteForInvoiceNo: string | null;
  creditNoteReason: string;
  replacesInvoiceId: string | null;
  snapshot: SerializedInvoiceSnapshot | null;
  patient: {
    id: string;
    uhid: string;
    name: string;
    mobile: string;
    ageYears: number | null;
    gender: string;
  };
  doctor: {
    id: string;
    name: string;
    registrationNo: string;
    allowSignatureOnBills: boolean;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface SerializedPayment {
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

export interface SerializedInstallmentItem {
  id: string;
  sequence: number;
  dueDate: string;
  dueDateIST: string;
  amountPaise: number;
  paidPaise: number;
  remainingPaise: number;
  status: InstallmentItemStatus;
}

export interface SerializedInstallmentPlan {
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
  schedule: SerializedInstallmentItem[];
  createdAt: string;
  updatedAt: string;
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

export async function ensureCounterDoc(key: string): Promise<void> {
  try {
    await Counter.updateOne({ key }, { $setOnInsert: { seq: 0 } }, { upsert: true });
  } catch {
    // Ignore duplicate key race during initial counter creation
  }
}

function buildInvoiceRef(inv: Pick<InvoiceDocument, 'id' | 'invoiceNo'>): string {
  return inv.invoiceNo || `DRAFT-${inv.id.slice(-6).toUpperCase()}`;
}

export function computeInstallmentItemStatus(
  amountPaise: number,
  paidPaise: number,
  dueDateIST: string,
  todayIST: string,
): InstallmentItemStatus {
  if (paidPaise >= amountPaise) return 'Paid';
  if (dueDateIST < todayIST) return 'Overdue';
  if (paidPaise > 0) return 'Partial';
  return 'Pending';
}

export async function reconcileInstallmentPlanForInvoice(
  invoiceId: Types.ObjectId,
  session?: ClientSession,
  referenceDate: Date = new Date(),
): Promise<InstallmentPlanDocument | null> {
  const plan = await InstallmentPlan.findOne(
    { invoiceId },
    null,
    session ? { session } : undefined,
  );
  if (!plan) {
    return null;
  }

  const payments = await Payment.find(
    { invoiceId },
    { amountPaise: 1 },
    session ? { session } : undefined,
  );
  const totalPaidPaise = payments.reduce((sum, p) => sum + p.amountPaise, 0);
  let remainingAllocatable = Math.max(0, totalPaidPaise - plan.downPaymentPaise);
  const todayIST = getISTDateKey(referenceDate);

  const sortedSchedule = [...plan.schedule].sort((a, b) => a.sequence - b.sequence);
  for (const item of sortedSchedule) {
    const allocated = Math.min(item.amountPaise, remainingAllocatable);
    item.paidPaise = allocated;
    remainingAllocatable -= allocated;
    item.status = computeInstallmentItemStatus(
      item.amountPaise,
      item.paidPaise,
      item.dueDateIST,
      todayIST,
    );
  }

  await plan.save(session ? { session } : undefined);
  return plan;
}

function serializeFrozenSnapshot(
  snapshot: InvoiceFrozenSnapshot | undefined,
): SerializedInvoiceSnapshot | null {
  if (!snapshot) return null;
  const allowSig = Boolean(snapshot.doctor?.allowSignatureOnBills);
  return {
    clinic: {
      name: snapshot.clinic.name,
      address: snapshot.clinic.address ?? '',
      phone: snapshot.clinic.phone ?? '',
      registrationNo: snapshot.clinic.registrationNo ?? '',
      gstin: snapshot.clinic.gstin ?? '',
      logoUrl: snapshot.clinic.logoKey ? createSignedReadUrl(snapshot.clinic.logoKey, 300) : null,
      stampUrl: snapshot.clinic.stampKey
        ? createSignedReadUrl(snapshot.clinic.stampKey, 300)
        : null,
    },
    doctor: snapshot.doctor
      ? {
          id: String(snapshot.doctor.id),
          name: snapshot.doctor.name,
          speciality: snapshot.doctor.speciality ?? '',
          registrationNo: snapshot.doctor.registrationNo ?? '',
          signatureUrl:
            allowSig && snapshot.doctor.signatureKey
              ? createSignedReadUrl(snapshot.doctor.signatureKey, 300)
              : null,
          allowSignatureOnBills: allowSig,
        }
      : null,
    patient: {
      name: snapshot.patient.name,
      uhid: snapshot.patient.uhid,
      ageYears: snapshot.patient.ageYears ?? null,
      gender: snapshot.patient.gender,
      mobile: snapshot.patient.mobile,
    },
  };
}

export async function serializeInvoices(invoices: InvoiceDocument[]): Promise<SerializedInvoice[]> {
  if (invoices.length === 0) return [];

  const invoiceIds = invoices.map((i) => i._id);
  const patientIds = Array.from(new Set(invoices.map((i) => String(i.patientId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const doctorIds = Array.from(
    new Set(invoices.map((i) => (i.doctorId ? String(i.doctorId) : '')).filter(Boolean)),
  ).map((id) => new mongoose.Types.ObjectId(id));
  const creditSourceIds = Array.from(
    new Set(
      invoices
        .map((i) => (i.creditNoteForInvoiceId ? String(i.creditNoteForInvoiceId) : ''))
        .filter(Boolean),
    ),
  ).map((id) => new mongoose.Types.ObjectId(id));

  const [patients, doctors, paymentSums, plans, linkedCreditNotes, creditSourceInvoices] =
    await Promise.all([
      Patient.find({ _id: { $in: patientIds } })
        .setOptions({ includeDeleted: true })
        .select('uhid name mobile dob ageYears gender'),
      doctorIds.length > 0
        ? User.find({ _id: { $in: doctorIds } })
            .setOptions({ includeDeleted: true })
            .select('name doctorProfile')
        : Promise.resolve([]),
      Payment.aggregate<{ _id: Types.ObjectId; paidPaise: number }>([
        { $match: { invoiceId: { $in: invoiceIds }, isDeleted: { $ne: true } } },
        { $group: { _id: '$invoiceId', paidPaise: { $sum: '$amountPaise' } } },
      ]),
      InstallmentPlan.find({ invoiceId: { $in: invoiceIds } }).select('invoiceId'),
      Invoice.find({
        kind: 'credit_note',
        creditNoteForInvoiceId: { $in: invoiceIds },
      }).select('invoiceNo creditNoteForInvoiceId'),
      creditSourceIds.length > 0
        ? Invoice.find({ _id: { $in: creditSourceIds } })
            .setOptions({ includeDeleted: true })
            .select('invoiceNo')
        : Promise.resolve([]),
    ]);

  const patientMap = new Map<string, PatientDocument>(patients.map((p) => [p.id, p]));
  const doctorMap = new Map<string, UserDocument>(doctors.map((d) => [d.id, d]));
  const paidMap = new Map<string, number>(
    paymentSums.map((row) => [String(row._id), row.paidPaise]),
  );
  const planSet = new Set<string>(plans.map((p) => String(p.invoiceId)));
  const creditNoteByOrigMap = new Map<string, { id: string; invoiceNo: string | null }>(
    linkedCreditNotes.map((cn) => [
      String(cn.creditNoteForInvoiceId),
      { id: cn.id, invoiceNo: cn.invoiceNo ?? null },
    ]),
  );
  const origInvoiceMap = new Map<string, string | null>(
    creditSourceInvoices.map((orig) => [orig.id, orig.invoiceNo ?? null]),
  );

  return invoices.map((inv) => {
    const pid = String(inv.patientId);
    const patient = patientMap.get(pid);
    const doctor = inv.doctorId ? doctorMap.get(String(inv.doctorId)) : undefined;
    const kind: InvoiceKind = inv.kind ?? 'invoice';
    const linkedCn = creditNoteByOrigMap.get(inv.id);
    const hasCreditNote = Boolean(linkedCn);
    const paidPaise = Math.max(0, paidMap.get(inv.id) ?? 0);
    const balancePaise =
      kind === 'credit_note' || hasCreditNote ? 0 : Math.max(0, inv.totalPaise - paidPaise);
    const paymentStatus: PaymentLabelStatus =
      balancePaise === 0 ? 'PAID' : paidPaise > 0 ? 'PARTLY PAID' : 'DUE';
    const lineDiscountSum = inv.items.reduce((sum, item) => sum + item.discountPaise, 0);
    const invoiceDiscountPaise =
      inv.invoiceDiscountPaise ?? Math.max(0, inv.discountPaise - lineDiscountSum);
    const serializedSnapshot = serializeFrozenSnapshot(inv.snapshot);

    const liveAgeYears = patient ? computeDisplayAgeYears(patient.dob, patient.ageYears) : null;

    return {
      id: inv.id,
      kind,
      invoiceNo: inv.invoiceNo ?? null,
      invoiceRef: buildInvoiceRef(inv),
      financialYear: inv.financialYear,
      patientId: pid,
      visitId: inv.visitId ? String(inv.visitId) : null,
      planId: inv.planId ? String(inv.planId) : null,
      dispenseId: inv.dispenseId ? String(inv.dispenseId) : null,
      doctorId: inv.doctorId ? String(inv.doctorId) : null,
      items: inv.items.map((item) => ({
        serviceId: item.serviceId ? String(item.serviceId) : null,
        medicineId: item.medicineId ? String(item.medicineId) : null,
        description: item.description,
        quantity: item.quantity,
        ratePaise: item.ratePaise,
        discountPaise: item.discountPaise,
        taxPct: item.taxPct,
        taxPaise: item.taxPaise,
        amountPaise: item.amountPaise,
      })),
      subtotalPaise: inv.subtotalPaise,
      invoiceDiscountPaise,
      discountPaise: inv.discountPaise,
      taxPaise: inv.taxPaise,
      totalPaise: inv.totalPaise,
      totalInWords: paiseToIndianWords(inv.totalPaise),
      paidPaise,
      balancePaise,
      paymentStatus,
      notes: inv.notes ?? '',
      status: inv.status,
      finalizedAt: inv.finalizedAt ? inv.finalizedAt.toISOString() : null,
      verificationToken: inv.verificationToken ?? null,
      pdfPrintCount: inv.pdfPrintCount ?? 0,
      hasInstallmentPlan: planSet.has(inv.id),
      hasCreditNote,
      creditNoteId: linkedCn?.id ?? null,
      creditNoteNo: linkedCn?.invoiceNo ?? null,
      creditNoteForInvoiceId: inv.creditNoteForInvoiceId
        ? String(inv.creditNoteForInvoiceId)
        : null,
      creditNoteForInvoiceNo: inv.creditNoteForInvoiceId
        ? (origInvoiceMap.get(String(inv.creditNoteForInvoiceId)) ?? null)
        : null,
      creditNoteReason: inv.creditNoteReason ?? '',
      replacesInvoiceId: inv.replacesInvoiceId ? String(inv.replacesInvoiceId) : null,
      snapshot: serializedSnapshot,
      patient: {
        id: pid,
        uhid: serializedSnapshot?.patient.uhid ?? patient?.uhid ?? '',
        name: serializedSnapshot?.patient.name ?? patient?.name ?? 'Unknown Patient',
        mobile: serializedSnapshot?.patient.mobile ?? patient?.mobile ?? '',
        ageYears: serializedSnapshot ? serializedSnapshot.patient.ageYears : liveAgeYears,
        gender: serializedSnapshot?.patient.gender ?? patient?.gender ?? '',
      },
      doctor: serializedSnapshot?.doctor
        ? {
            id: serializedSnapshot.doctor.id,
            name: serializedSnapshot.doctor.name,
            registrationNo: serializedSnapshot.doctor.registrationNo,
            allowSignatureOnBills: serializedSnapshot.doctor.allowSignatureOnBills,
          }
        : doctor
          ? {
              id: doctor.id,
              name: doctor.name,
              registrationNo: doctor.doctorProfile?.registrationNo ?? '',
              allowSignatureOnBills: Boolean(doctor.doctorProfile?.allowSignatureOnBills),
            }
          : null,
      createdAt: inv.createdAt.toISOString(),
      updatedAt: inv.updatedAt.toISOString(),
    };
  });
}

export async function serializePayments(payments: PaymentDocument[]): Promise<SerializedPayment[]> {
  if (payments.length === 0) return [];

  const paymentIds = payments.map((p) => p._id);
  const invoiceIds = Array.from(new Set(payments.map((p) => String(p.invoiceId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const patientIds = Array.from(new Set(payments.map((p) => String(p.patientId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const userIds = Array.from(
    new Set(
      payments
        .flatMap((p) => [
          String(p.receivedBy),
          p.approvedBy ? String(p.approvedBy) : '',
          p.reversalRequestedBy ? String(p.reversalRequestedBy) : '',
        ])
        .filter(Boolean),
    ),
  ).map((id) => new mongoose.Types.ObjectId(id));

  const [invoices, patients, users, reversals] = await Promise.all([
    Invoice.find({ _id: { $in: invoiceIds } })
      .setOptions({ includeDeleted: true })
      .select('invoiceNo'),
    Patient.find({ _id: { $in: patientIds } })
      .setOptions({ includeDeleted: true })
      .select('uhid name mobile'),
    User.find({ _id: { $in: userIds } })
      .setOptions({ includeDeleted: true })
      .select('name'),
    Payment.find({ reversalOf: { $in: paymentIds } }).select('reversalOf'),
  ]);

  const invoiceMap = new Map(invoices.map((i) => [i.id, i]));
  const patientMap = new Map(patients.map((p) => [p.id, p]));
  const userMap = new Map(users.map((u) => [u.id, u]));
  const reversalByOriginalMap = new Map(reversals.map((r) => [String(r.reversalOf), r.id]));

  return payments.map((pay) => {
    const pid = String(pay.patientId);
    const invId = String(pay.invoiceId);
    const patient = patientMap.get(pid);
    const inv = invoiceMap.get(invId);
    const receiver = userMap.get(String(pay.receivedBy));
    const approver = pay.approvedBy ? userMap.get(String(pay.approvedBy)) : undefined;
    const requester = pay.reversalRequestedBy
      ? userMap.get(String(pay.reversalRequestedBy))
      : undefined;
    const reversedByPaymentId = reversalByOriginalMap.get(pay.id) ?? null;

    return {
      id: pay.id,
      receiptNo: pay.receiptNo,
      financialYear: pay.financialYear,
      invoiceId: invId,
      invoiceRef: inv ? buildInvoiceRef(inv) : `INV-${invId.slice(-6).toUpperCase()}`,
      patientId: pid,
      patient: {
        id: pid,
        uhid: patient?.uhid ?? '',
        name: patient?.name ?? 'Unknown Patient',
        mobile: patient?.mobile ?? '',
      },
      amountPaise: pay.amountPaise,
      mode: pay.mode,
      reference: pay.reference ?? '',
      note: pay.note ?? '',
      receivedBy: {
        id: String(pay.receivedBy),
        name: receiver?.name ?? 'Clinic Staff',
      },
      paidAt: pay.paidAt.toISOString(),
      paidDateIST: pay.paidDateIST,
      reversalOf: pay.reversalOf ? String(pay.reversalOf) : null,
      isReversal: Boolean(pay.reversalOf),
      isReversed: Boolean(reversedByPaymentId),
      reversedByPaymentId,
      reversalReason: pay.reversalReason ?? '',
      approvedBy: approver ? { id: approver.id, name: approver.name } : null,
      reversalRequestStatus: pay.reversalRequestStatus ?? 'none',
      reversalRequestedByName: requester?.name ?? null,
      reversalRequestedAt: pay.reversalRequestedAt ? pay.reversalRequestedAt.toISOString() : null,
      reversalRequestReason: pay.reversalRequestReason ?? '',
      reversalRejectionReason: pay.reversalRejectionReason ?? '',
      receiptPdfUrl: pay.receiptPdfKey ? createSignedReadUrl(pay.receiptPdfKey, 300) : null,
      createdAt: pay.createdAt.toISOString(),
    };
  });
}

export async function serializeInstallmentPlans(
  plans: InstallmentPlanDocument[],
): Promise<SerializedInstallmentPlan[]> {
  if (plans.length === 0) return [];

  const invoiceIds = Array.from(new Set(plans.map((p) => String(p.invoiceId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const patientIds = Array.from(new Set(plans.map((p) => String(p.patientId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );

  const [invoices, patients, paymentSums] = await Promise.all([
    Invoice.find({ _id: { $in: invoiceIds } })
      .setOptions({ includeDeleted: true })
      .select('invoiceNo totalPaise'),
    Patient.find({ _id: { $in: patientIds } })
      .setOptions({ includeDeleted: true })
      .select('uhid name mobile'),
    Payment.aggregate<{ _id: Types.ObjectId; paidPaise: number }>([
      { $match: { invoiceId: { $in: invoiceIds }, isDeleted: { $ne: true } } },
      { $group: { _id: '$invoiceId', paidPaise: { $sum: '$amountPaise' } } },
    ]),
  ]);

  const invoiceMap = new Map(invoices.map((i) => [i.id, i]));
  const patientMap = new Map(patients.map((p) => [p.id, p]));
  const paidMap = new Map<string, number>(paymentSums.map((r) => [String(r._id), r.paidPaise]));
  const todayIST = getISTDateKey(new Date());

  return plans.map((plan) => {
    const invId = String(plan.invoiceId);
    const pid = String(plan.patientId);
    const inv = invoiceMap.get(invId);
    const patient = patientMap.get(pid);
    const invoiceTotalPaise = inv?.totalPaise ?? plan.totalPaise;
    const invoicePaidPaise = Math.max(0, paidMap.get(invId) ?? 0);
    const invoiceBalancePaise = Math.max(0, invoiceTotalPaise - invoicePaidPaise);

    return {
      id: plan.id,
      invoiceId: invId,
      invoiceRef: inv ? buildInvoiceRef(inv) : `INV-${invId.slice(-6).toUpperCase()}`,
      invoiceTotalPaise,
      invoicePaidPaise,
      invoiceBalancePaise,
      patientId: pid,
      patient: {
        id: pid,
        uhid: patient?.uhid ?? '',
        name: patient?.name ?? 'Unknown Patient',
        mobile: patient?.mobile ?? '',
      },
      totalPaise: plan.totalPaise,
      downPaymentPaise: plan.downPaymentPaise,
      frequency: plan.frequency,
      schedule: [...plan.schedule]
        .sort((a, b) => a.sequence - b.sequence)
        .map((item) => {
          const status = computeInstallmentItemStatus(
            item.amountPaise,
            item.paidPaise,
            item.dueDateIST,
            todayIST,
          );
          return {
            id: String(item._id),
            sequence: item.sequence,
            dueDate: item.dueDate.toISOString(),
            dueDateIST: item.dueDateIST,
            amountPaise: item.amountPaise,
            paidPaise: item.paidPaise,
            remainingPaise: Math.max(0, item.amountPaise - item.paidPaise),
            status,
          };
        }),
      createdAt: plan.createdAt.toISOString(),
      updatedAt: plan.updatedAt.toISOString(),
    };
  });
}

export interface DraftInvoiceItemInput {
  serviceId?: string;
  medicineId?: string;
  description?: string;
  quantity: number;
  ratePaise?: number;
  discountPaise?: number;
  taxPct?: number;
}

async function resolveLineItemsWithCatalog(
  rawItems: DraftInvoiceItemInput[],
): Promise<InvoiceItemInput[]> {
  const serviceIds = Array.from(
    new Set(rawItems.map((i) => i.serviceId).filter((id): id is string => Boolean(id))),
  );
  const services = serviceIds.length > 0 ? await Service.find({ _id: { $in: serviceIds } }) : [];
  const serviceMap = new Map(services.map((s) => [s.id, s]));

  return rawItems.map((item) => {
    if (!item.serviceId) {
      if (!item.description?.trim()) {
        throw new BadRequestError('Line item description is required');
      }
      if (item.ratePaise === undefined) {
        throw new BadRequestError('Line item ratePaise is required for custom items');
      }
      return {
        ...(item.medicineId ? { medicineId: item.medicineId } : {}),
        description: item.description.trim(),
        quantity: item.quantity,
        ratePaise: item.ratePaise,
        discountPaise: item.discountPaise ?? 0,
        taxPct: item.taxPct ?? 0,
      };
    }

    const svc = serviceMap.get(item.serviceId);
    if (!svc) {
      throw new NotFoundError(`Service not found: ${item.serviceId}`);
    }
    return {
      serviceId: svc.id,
      ...(item.medicineId ? { medicineId: item.medicineId } : {}),
      description: item.description?.trim() || svc.name,
      quantity: item.quantity,
      ratePaise: item.ratePaise ?? svc.defaultPricePaise,
      discountPaise: item.discountPaise ?? 0,
      taxPct: item.taxPct ?? svc.taxPct,
    };
  });
}

export async function createDraftInvoice(
  input: {
    patientId: string;
    visitId?: string;
    planId?: string;
    doctorId?: string;
    items: DraftInvoiceItemInput[];
    invoiceDiscountPaise?: number;
    notes?: string;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedInvoice> {
  const patient = await Patient.findById(input.patientId).select('_id');
  if (!patient) {
    throw new NotFoundError('Patient not found');
  }

  let resolvedDoctorId = input.doctorId;
  if (input.visitId) {
    const visit = await Visit.findById(input.visitId).select('patientId doctorId');
    if (!visit) {
      throw new NotFoundError('Visit not found');
    }
    if (String(visit.patientId) !== input.patientId) {
      throw new BadRequestError('Visit does not belong to this patient');
    }
    if (!resolvedDoctorId) {
      resolvedDoctorId = String(visit.doctorId);
    }
  }

  if (input.planId) {
    const plan = await TreatmentPlan.findById(input.planId).select('patientId doctorId');
    if (!plan) {
      throw new NotFoundError('Treatment plan not found');
    }
    if (String(plan.patientId) !== input.patientId) {
      throw new BadRequestError('Treatment plan does not belong to this patient');
    }
    if (!resolvedDoctorId) {
      resolvedDoctorId = String(plan.doctorId);
    }
  }

  if (resolvedDoctorId) {
    const docUser = await User.findById(resolvedDoctorId).select('_id roles');
    if (!docUser || !docUser.roles.includes('doctor')) {
      throw new NotFoundError('Doctor not found');
    }
  }

  const resolvedItems = await resolveLineItemsWithCatalog(input.items);
  const computed = computeInvoiceTotals(resolvedItems, input.invoiceDiscountPaise ?? 0);
  const fy = getFinancialYear(new Date());

  const invoice = await Invoice.create({
    financialYear: fy,
    patientId: patient._id,
    visitId: input.visitId ? new mongoose.Types.ObjectId(input.visitId) : undefined,
    planId: input.planId ? new mongoose.Types.ObjectId(input.planId) : undefined,
    doctorId: resolvedDoctorId ? new mongoose.Types.ObjectId(resolvedDoctorId) : undefined,
    items: computed.items.map((item) => ({
      ...(item.serviceId ? { serviceId: new mongoose.Types.ObjectId(item.serviceId) } : {}),
      description: item.description,
      quantity: item.quantity,
      ratePaise: item.ratePaise,
      discountPaise: item.discountPaise,
      taxPct: item.taxPct,
      taxPaise: item.taxPaise,
      amountPaise: item.amountPaise,
    })),
    subtotalPaise: computed.subtotalPaise,
    invoiceDiscountPaise: input.invoiceDiscountPaise ?? 0,
    discountPaise: computed.discountPaise,
    taxPaise: computed.taxPaise,
    totalPaise: computed.totalPaise,
    notes: input.notes?.trim() || undefined,
    status: 'draft',
    createdBy: new mongoose.Types.ObjectId(actor.id),
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'invoice.create',
    entity: 'Invoice',
    entityId: invoice.id,
    diff: {
      status: invoice.status,
      totalPaise: invoice.totalPaise,
      itemCount: invoice.items.length,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeInvoices([invoice]);
  return serialized!;
}

export async function updateDraftInvoice(
  invoiceId: string,
  input: {
    items?: DraftInvoiceItemInput[];
    invoiceDiscountPaise?: number;
    notes?: string | null;
    doctorId?: string | null;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedInvoice> {
  if (input.doctorId) {
    const docUser = await User.findById(input.doctorId).select('_id roles');
    if (!docUser || !docUser.roles.includes('doctor')) {
      throw new NotFoundError('Doctor not found');
    }
  }

  const resolvedItems = input.items ? await resolveLineItemsWithCatalog(input.items) : undefined;

  const lockKey = `invoice_pay_lock:${invoiceId}`;
  await ensureCounterDoc(lockKey);

  const updated = await withTransaction(async (session) => {
    await nextSequence(lockKey, session);
    const invoice = await Invoice.findById(invoiceId, null, { session });
    if (!invoice) {
      throw new NotFoundError('Invoice not found');
    }
    if (invoice.status !== 'draft') {
      throw new ConflictError(
        `Only draft invoices can be edited (current status: ${invoice.status})`,
        undefined,
        'INVOICE_LOCKED',
      );
    }

    if (resolvedItems !== undefined || input.invoiceDiscountPaise !== undefined) {
      const itemsToCompute: InvoiceItemInput[] =
        resolvedItems ??
        invoice.items.map((item) => ({
          ...(item.serviceId ? { serviceId: String(item.serviceId) } : {}),
          ...(item.medicineId ? { medicineId: String(item.medicineId) } : {}),
          description: item.description,
          quantity: item.quantity,
          ratePaise: item.ratePaise,
          discountPaise: item.discountPaise,
          taxPct: item.taxPct,
        }));
      const existingLineDiscountSum = invoice.items.reduce(
        (sum, item) => sum + item.discountPaise,
        0,
      );
      const currentInvoiceDiscount =
        invoice.invoiceDiscountPaise ??
        Math.max(0, invoice.discountPaise - existingLineDiscountSum);
      const targetInvoiceDiscount = input.invoiceDiscountPaise ?? currentInvoiceDiscount;
      const computed = computeInvoiceTotals(itemsToCompute, targetInvoiceDiscount);

      const paymentAgg = await Payment.aggregate<{ paidPaise: number }>([
        { $match: { invoiceId: invoice._id, isDeleted: { $ne: true } } },
        { $group: { _id: null, paidPaise: { $sum: '$amountPaise' } } },
      ]).session(session);
      const paidPaise = paymentAgg[0]?.paidPaise ?? 0;
      if (computed.totalPaise < paidPaise) {
        throw new ConflictError(
          `Invoice total cannot be reduced below amount already paid (${formatINR(paidPaise)})`,
          { paidPaise, newTotalPaise: computed.totalPaise },
          'INVOICE_TOTAL_BELOW_PAID',
        );
      }

      const existingPlan = await InstallmentPlan.findOne({ invoiceId: invoice._id }, null, {
        session,
      });
      if (existingPlan && computed.totalPaise !== invoice.totalPaise) {
        throw new ConflictError(
          'Cannot change invoice total after an installment plan is created',
          undefined,
          'INSTALLMENT_PLAN_EXISTS',
        );
      }

      invoice.items = computed.items.map((item) => ({
        ...(item.serviceId ? { serviceId: new mongoose.Types.ObjectId(item.serviceId) } : {}),
        ...(item.medicineId ? { medicineId: new mongoose.Types.ObjectId(item.medicineId) } : {}),
        description: item.description,
        quantity: item.quantity,
        ratePaise: item.ratePaise,
        discountPaise: item.discountPaise,
        taxPct: item.taxPct,
        taxPaise: item.taxPaise,
        amountPaise: item.amountPaise,
      }));
      invoice.subtotalPaise = computed.subtotalPaise;
      invoice.invoiceDiscountPaise = targetInvoiceDiscount;
      invoice.discountPaise = computed.discountPaise;
      invoice.taxPaise = computed.taxPaise;
      invoice.totalPaise = computed.totalPaise;
    }

    if (input.notes !== undefined) {
      invoice.notes = input.notes === null || input.notes === '' ? undefined : input.notes;
    }
    if (input.doctorId !== undefined) {
      invoice.doctorId =
        input.doctorId === null ? undefined : new mongoose.Types.ObjectId(input.doctorId);
    }

    await invoice.save({ session });
    return invoice;
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'invoice.update',
    entity: 'Invoice',
    entityId: updated.id,
    diff: { totalPaise: updated.totalPaise, status: updated.status },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeInvoices([updated]);
  return serialized!;
}

export async function listInvoices(query: {
  patientId?: string;
  visitId?: string;
  status?: InvoiceStatus;
  page: number;
  limit: number;
}) {
  const filter: Record<string, unknown> = {};
  if (query.patientId) filter.patientId = new mongoose.Types.ObjectId(query.patientId);
  if (query.visitId) filter.visitId = new mongoose.Types.ObjectId(query.visitId);
  if (query.status) filter.status = query.status;

  const skip = (query.page - 1) * query.limit;
  const [docs, total] = await Promise.all([
    Invoice.find(filter).sort({ createdAt: -1 }).skip(skip).limit(query.limit),
    Invoice.countDocuments(filter),
  ]);

  return {
    invoices: await serializeInvoices(docs),
    total,
    page: query.page,
    limit: query.limit,
  };
}

function buildVerificationUrl(token: string, originOverride?: string): string {
  const baseOrigin = (originOverride || env.CLIENT_ORIGINS[0] || 'http://localhost:5174').replace(
    /\/+$/,
    '',
  );
  return `${baseOrigin}/verify/${token}`;
}

export async function generateQrAssets(
  token: string | undefined,
  originOverride?: string,
): Promise<{ verificationUrl?: string; qrDataUri?: string; qrBuffer?: Buffer }> {
  if (!token) return {};
  const verificationUrl = buildVerificationUrl(token, originOverride);
  const [qrDataUri, qrBuffer] = await Promise.all([
    QRCode.toDataURL(verificationUrl, { margin: 1, width: 140 }),
    QRCode.toBuffer(verificationUrl, { margin: 1, width: 140 }),
  ]);
  return { verificationUrl, qrDataUri, qrBuffer };
}

async function loadImageAsset(
  storageKey: string | undefined,
): Promise<{ dataUri: string; buffer: Buffer } | null> {
  if (!storageKey) return null;
  try {
    const stored = await readStoredObject(storageKey);
    return {
      dataUri: `data:${stored.mime};base64,${stored.buffer.toString('base64')}`,
      buffer: stored.buffer,
    };
  } catch {
    return null;
  }
}

export async function getInvoiceById(invoiceId: string, originOverride?: string) {
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) {
    throw new NotFoundError('Invoice not found');
  }
  const [payments, plan, qrAssets] = await Promise.all([
    Payment.find({ invoiceId: invoice._id }).sort({ paidAt: 1, createdAt: 1 }),
    InstallmentPlan.findOne({ invoiceId: invoice._id }),
    generateQrAssets(invoice.verificationToken, originOverride),
  ]);

  const [serializedInv] = await serializeInvoices([invoice]);
  const serializedPayments = await serializePayments(payments);
  const serializedPlan = plan ? (await serializeInstallmentPlans([plan]))[0]! : null;

  return {
    invoice: serializedInv!,
    payments: serializedPayments,
    installmentPlan: serializedPlan,
    verificationPath: invoice.verificationToken ? `/verify/${invoice.verificationToken}` : null,
    qrDataUrl: qrAssets.qrDataUri ?? null,
  };
}

async function buildReceiptInput(payment: PaymentDocument): Promise<ReceiptPdfInput> {
  const [{ settings }, invoice, patient, receiver, invoicePayments, originalPayment] =
    await Promise.all([
      ensureDefaultClinicSettings(),
      Invoice.findById(payment.invoiceId).setOptions({ includeDeleted: true }),
      Patient.findById(payment.patientId)
        .setOptions({ includeDeleted: true })
        .select('name uhid mobile'),
      User.findById(payment.receivedBy).setOptions({ includeDeleted: true }).select('name'),
      Payment.find({ invoiceId: payment.invoiceId }).select('amountPaise'),
      payment.reversalOf
        ? Payment.findById(payment.reversalOf)
            .setOptions({ includeDeleted: true })
            .select('receiptNo')
        : Promise.resolve(null),
    ]);

  const invoiceTotalPaise = invoice?.totalPaise ?? 0;
  const invoicePaidPaise = Math.max(
    0,
    invoicePayments.reduce((sum, p) => sum + p.amountPaise, 0),
  );
  const invoiceBalancePaise = Math.max(0, invoiceTotalPaise - invoicePaidPaise);

  return {
    clinicName: settings.name,
    clinicAddress: settings.address ?? '',
    clinicPhone: settings.phone ?? '',
    clinicRegistrationNo: settings.registrationNo ?? '',
    clinicGstin: settings.gstin ?? undefined,
    receiptNo: payment.receiptNo,
    paidAt: payment.paidAt,
    patientName: patient?.name ?? 'Patient',
    patientUhid: patient?.uhid ?? '',
    patientMobile: patient?.mobile ?? '',
    invoiceRef: invoice ? buildInvoiceRef(invoice) : String(payment.invoiceId),
    invoiceTotalPaise,
    invoicePaidPaise,
    invoiceBalancePaise,
    amountPaise: payment.amountPaise,
    mode: payment.mode,
    reference: payment.reference ?? undefined,
    note: payment.note ?? undefined,
    receivedByName: receiver?.name ?? 'Clinic Staff',
    isReversal: Boolean(payment.reversalOf),
    reversalOfReceiptNo: originalPayment?.receiptNo,
    reversalReason: payment.reversalReason ?? undefined,
  };
}

export async function generateAndAttachReceiptPdf(payment: PaymentDocument): Promise<void> {
  try {
    const input = await buildReceiptInput(payment);
    const { buffer } = await generatePaymentReceiptPdf(input);
    const saved = await saveGeneratedPdfBuffer(buffer);
    payment.receiptPdfKey = saved.storageKey;
    await payment.save();
  } catch (err) {
    logger.error('Failed to persist generated receipt PDF', {
      paymentId: payment.id,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function getPaymentReceiptPdfBuffer(paymentId: string): Promise<{
  buffer: Buffer;
  receiptNo: string;
}> {
  const payment = await Payment.findById(paymentId);
  if (!payment) {
    throw new NotFoundError('Payment not found');
  }

  if (payment.receiptPdfKey) {
    try {
      const stored = await readStoredObject(payment.receiptPdfKey);
      return { buffer: stored.buffer, receiptNo: payment.receiptNo };
    } catch {
      // Regenerate if local file missing
    }
  }

  const input = await buildReceiptInput(payment);
  const { buffer } = await generatePaymentReceiptPdf(input);
  try {
    const saved = await saveGeneratedPdfBuffer(buffer);
    payment.receiptPdfKey = saved.storageKey;
    await payment.save();
  } catch (err) {
    logger.warn('Could not cache generated receipt PDF to storage', {
      paymentId: payment.id,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  }
  return { buffer, receiptNo: payment.receiptNo };
}

export async function recordPayment(
  input: {
    invoiceId: string;
    amountPaise: number;
    mode: PaymentMode;
    reference?: string;
    note?: string;
    paidAt?: Date;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<{
  payment: SerializedPayment;
  invoice: SerializedInvoice;
  installmentPlan: SerializedInstallmentPlan | null;
}> {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new BadRequestError('Payment amount must be a positive integer in paise');
  }

  const paidAt = input.paidAt ?? new Date();
  const paidDateIST = getISTDateKey(paidAt);
  const fy = getFinancialYear(paidAt);
  const receiptCounterKey = `receipt:${fy}`;
  const payLockKey = `invoice_pay_lock:${input.invoiceId}`;

  await ensureDefaultClinicSettings();
  await Promise.all([ensureCounterDoc(receiptCounterKey), ensureCounterDoc(payLockKey)]);

  const txResult = await withTransaction(async (session) => {
    await nextSequence(payLockKey, session);

    const invoice = await Invoice.findById(input.invoiceId, null, { session });
    if (!invoice) {
      throw new NotFoundError('Invoice not found');
    }
    if (invoice.status === 'cancelled') {
      throw new ConflictError(
        'Cannot record payment on a cancelled invoice',
        undefined,
        'INVOICE_CANCELLED',
      );
    }
    if (invoice.kind === 'credit_note') {
      throw new ConflictError(
        'Cannot record payment against a credit note',
        undefined,
        'CREDIT_NOTE_NO_PAYMENT',
      );
    }
    const existingCreditNote = await Invoice.findOne(
      { kind: 'credit_note', creditNoteForInvoiceId: invoice._id },
      { _id: 1 },
      { session },
    );
    if (existingCreditNote) {
      throw new ConflictError(
        'Cannot record payment on an invoice that has been credited',
        undefined,
        'INVOICE_CREDITED',
      );
    }

    const existingPayments = await Payment.find(
      { invoiceId: invoice._id },
      { amountPaise: 1 },
      { session },
    );
    const currentPaidPaise = existingPayments.reduce((sum, p) => sum + p.amountPaise, 0);
    const balancePaise = Math.max(0, invoice.totalPaise - currentPaidPaise);

    if (input.amountPaise > balancePaise) {
      throw new ConflictError(
        `Payment amount (${formatINR(input.amountPaise)}) exceeds remaining balance (${formatINR(balancePaise)})`,
        { balancePaise, attemptedPaise: input.amountPaise },
        'OVERPAYMENT_REJECTED',
      );
    }

    const settings = await ClinicSettings.findOne({ singletonKey: 'default' }, null, { session });
    const prefix = settings?.receiptPrefix || 'REC';
    const seq = await nextSequence(receiptCounterKey, session);
    const receiptNo = `${prefix}/${fy}/${String(seq).padStart(4, '0')}`;

    const docs = await Payment.create(
      [
        {
          receiptNo,
          financialYear: fy,
          invoiceId: invoice._id,
          patientId: invoice.patientId,
          amountPaise: input.amountPaise,
          mode: input.mode,
          reference: input.reference?.trim() || undefined,
          note: input.note?.trim() || undefined,
          receivedBy: new mongoose.Types.ObjectId(actor.id),
          paidAt,
          paidDateIST,
          reversalRequestStatus: 'none',
        },
      ],
      { session },
    );

    const createdPayment = docs[0]!;
    const updatedPlan = await reconcileInstallmentPlanForInvoice(invoice._id, session, paidAt);

    return { createdPayment, invoice, updatedPlan };
  });

  await generateAndAttachReceiptPdf(txResult.createdPayment);

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'payment.create',
    entity: 'Payment',
    entityId: txResult.createdPayment.id,
    diff: {
      receiptNo: txResult.createdPayment.receiptNo,
      invoiceId: txResult.invoice.id,
      amountPaise: txResult.createdPayment.amountPaise,
      mode: txResult.createdPayment.mode,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [[serializedPayment], [serializedInvoice], serializedPlanList] = await Promise.all([
    serializePayments([txResult.createdPayment]),
    serializeInvoices([txResult.invoice]),
    txResult.updatedPlan ? serializeInstallmentPlans([txResult.updatedPlan]) : Promise.resolve([]),
  ]);

  return {
    payment: serializedPayment!,
    invoice: serializedInvoice!,
    installmentPlan: serializedPlanList[0] ?? null,
  };
}

export async function createInstallmentPlan(
  input: {
    invoiceId: string;
    downPaymentPaise: number;
    numberOfInstallments: number;
    frequency: InstallmentFrequency;
    firstDueDate?: string;
    customDates?: string[];
    downPaymentMode?: PaymentMode;
    downPaymentReference?: string;
    downPaymentNote?: string;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<{
  installmentPlan: SerializedInstallmentPlan;
  downPaymentReceipt: SerializedPayment | null;
  invoice: SerializedInvoice;
}> {
  if (!Number.isInteger(input.downPaymentPaise) || input.downPaymentPaise < 0) {
    throw new BadRequestError('Down payment must be a non-negative integer in paise');
  }
  if (
    !Number.isInteger(input.numberOfInstallments) ||
    input.numberOfInstallments < 1 ||
    input.numberOfInstallments > 60
  ) {
    throw new BadRequestError('Number of installments must be between 1 and 60');
  }

  const now = new Date();
  const todayIST = getISTDateKey(now);

  let dueDateKeys: string[] = [];
  if (input.frequency === 'custom') {
    if (!input.customDates || input.customDates.length !== input.numberOfInstallments) {
      throw new BadRequestError(
        `customDates must contain exactly ${input.numberOfInstallments} dates`,
      );
    }
    dueDateKeys = input.customDates;
  } else {
    const startKey =
      input.firstDueDate ||
      (input.frequency === 'weekly' ? addISTDays(todayIST, 7) : addISTMonths(todayIST, 1));
    for (let i = 0; i < input.numberOfInstallments; i += 1) {
      dueDateKeys.push(
        input.frequency === 'weekly' ? addISTDays(startKey, i * 7) : addISTMonths(startKey, i),
      );
    }
  }

  const fy = getFinancialYear(now);
  const receiptCounterKey = `receipt:${fy}`;
  const payLockKey = `invoice_pay_lock:${input.invoiceId}`;

  await ensureDefaultClinicSettings();
  await Promise.all([ensureCounterDoc(receiptCounterKey), ensureCounterDoc(payLockKey)]);

  const txResult = await withTransaction(async (session) => {
    await nextSequence(payLockKey, session);

    const invoice = await Invoice.findById(input.invoiceId, null, { session });
    if (!invoice) {
      throw new NotFoundError('Invoice not found');
    }
    if (invoice.status === 'cancelled') {
      throw new ConflictError(
        'Cannot create installment plan on a cancelled invoice',
        undefined,
        'INVOICE_CANCELLED',
      );
    }
    if (invoice.kind === 'credit_note') {
      throw new ConflictError(
        'Cannot create installment plan on a credit note',
        undefined,
        'CREDIT_NOTE_NO_PAYMENT',
      );
    }
    const existingCreditNote = await Invoice.findOne(
      { kind: 'credit_note', creditNoteForInvoiceId: invoice._id },
      { _id: 1 },
      { session },
    );
    if (existingCreditNote) {
      throw new ConflictError(
        'Cannot create installment plan on an invoice that has been credited',
        undefined,
        'INVOICE_CREDITED',
      );
    }
    if (invoice.totalPaise <= 0) {
      throw new BadRequestError('Invoice total must be positive to create an installment plan');
    }
    if (input.downPaymentPaise >= invoice.totalPaise) {
      throw new BadRequestError('Down payment must be less than the invoice total');
    }

    const financedPaise = invoice.totalPaise - input.downPaymentPaise;
    const n = input.numberOfInstallments;
    if (financedPaise < n) {
      throw new BadRequestError(
        'Financed balance after down payment must be at least 1 paise per installment',
      );
    }

    const existingPlan = await InstallmentPlan.findOne({ invoiceId: invoice._id }, null, {
      session,
    });
    if (existingPlan) {
      throw new ConflictError(
        'An installment plan already exists for this invoice',
        undefined,
        'INSTALLMENT_PLAN_EXISTS',
      );
    }

    const existingPayments = await Payment.find(
      { invoiceId: invoice._id },
      { amountPaise: 1 },
      { session },
    );
    let totalPaidPaise = existingPayments.reduce((sum, p) => sum + p.amountPaise, 0);
    if (totalPaidPaise >= invoice.totalPaise) {
      throw new ConflictError(
        'Cannot create an installment plan on an already paid invoice',
        undefined,
        'INVOICE_ALREADY_PAID',
      );
    }

    let createdDownPayment: PaymentDocument | null = null;
    if (totalPaidPaise < input.downPaymentPaise) {
      const neededDownPayment = input.downPaymentPaise - totalPaidPaise;
      const settings = await ClinicSettings.findOne({ singletonKey: 'default' }, null, { session });
      const prefix = settings?.receiptPrefix || 'REC';
      const seq = await nextSequence(receiptCounterKey, session);
      const receiptNo = `${prefix}/${fy}/${String(seq).padStart(4, '0')}`;

      const downDocs = await Payment.create(
        [
          {
            receiptNo,
            financialYear: fy,
            invoiceId: invoice._id,
            patientId: invoice.patientId,
            amountPaise: neededDownPayment,
            mode: input.downPaymentMode ?? 'cash',
            reference: input.downPaymentReference?.trim() || undefined,
            note: input.downPaymentNote?.trim() || 'Installment plan down payment',
            receivedBy: new mongoose.Types.ObjectId(actor.id),
            paidAt: now,
            paidDateIST: todayIST,
            reversalRequestStatus: 'none',
          },
        ],
        { session },
      );
      createdDownPayment = downDocs[0]!;
      totalPaidPaise += neededDownPayment;
    }

    const baseAmount = Math.floor(financedPaise / n);
    const remainder = financedPaise - baseAmount * n;

    let remainingAllocatable = Math.max(0, totalPaidPaise - input.downPaymentPaise);
    const scheduleItems = dueDateKeys.map((dueKey, idx) => {
      const amountPaise = idx === n - 1 ? baseAmount + remainder : baseAmount;
      const allocated = Math.min(amountPaise, remainingAllocatable);
      remainingAllocatable -= allocated;
      return {
        _id: new mongoose.Types.ObjectId(),
        sequence: idx + 1,
        dueDate: istDateKeyToDate(dueKey),
        dueDateIST: dueKey,
        amountPaise,
        paidPaise: allocated,
        status: computeInstallmentItemStatus(amountPaise, allocated, dueKey, todayIST),
      };
    });

    const planDocs = await InstallmentPlan.create(
      [
        {
          invoiceId: invoice._id,
          patientId: invoice.patientId,
          totalPaise: invoice.totalPaise,
          downPaymentPaise: input.downPaymentPaise,
          frequency: input.frequency,
          schedule: scheduleItems,
          createdBy: new mongoose.Types.ObjectId(actor.id),
        },
      ],
      { session },
    );

    return {
      plan: planDocs[0]!,
      createdDownPayment,
      invoice,
    };
  });

  if (txResult.createdDownPayment) {
    await generateAndAttachReceiptPdf(txResult.createdDownPayment);
    await recordAudit({
      actorId: actor.id,
      actorRoles: actor.roles,
      action: 'payment.create',
      entity: 'Payment',
      entityId: txResult.createdDownPayment.id,
      diff: {
        receiptNo: txResult.createdDownPayment.receiptNo,
        invoiceId: txResult.invoice.id,
        amountPaise: txResult.createdDownPayment.amountPaise,
        mode: txResult.createdDownPayment.mode,
        downPayment: true,
      },
      ip: auditMeta.ip,
      userAgent: auditMeta.userAgent,
    });
  }

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'installment_plan.create',
    entity: 'InstallmentPlan',
    entityId: txResult.plan.id,
    diff: {
      invoiceId: txResult.invoice.id,
      totalPaise: txResult.plan.totalPaise,
      downPaymentPaise: txResult.plan.downPaymentPaise,
      installments: txResult.plan.schedule.length,
      frequency: txResult.plan.frequency,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [[serializedPlan], serializedPaymentList, [serializedInvoice]] = await Promise.all([
    serializeInstallmentPlans([txResult.plan]),
    txResult.createdDownPayment
      ? serializePayments([txResult.createdDownPayment])
      : Promise.resolve([]),
    serializeInvoices([txResult.invoice]),
  ]);

  return {
    installmentPlan: serializedPlan!,
    downPaymentReceipt: serializedPaymentList[0] ?? null,
    invoice: serializedInvoice!,
  };
}

export async function requestPaymentReversal(
  paymentId: string,
  reason: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedPayment> {
  const payment = await Payment.findById(paymentId);
  if (!payment) {
    throw new NotFoundError('Payment not found');
  }
  if (payment.amountPaise <= 0 || payment.reversalOf) {
    throw new BadRequestError('Cannot request reversal of a reversal entry');
  }

  const existingReversal = await Payment.findOne({ reversalOf: payment._id }).select('_id');
  if (existingReversal) {
    throw new ConflictError('Payment has already been reversed', undefined, 'ALREADY_REVERSED');
  }
  if (payment.reversalRequestStatus === 'pending') {
    throw new ConflictError(
      'A reversal request is already pending admin approval for this payment',
      undefined,
      'REVERSAL_ALREADY_PENDING',
    );
  }

  payment.reversalRequestStatus = 'pending';
  payment.reversalRequestedBy = new mongoose.Types.ObjectId(actor.id);
  payment.reversalRequestedAt = new Date();
  payment.reversalRequestReason = reason.trim();
  payment.reversalRejectedBy = undefined;
  payment.reversalRejectedAt = undefined;
  payment.reversalRejectionReason = undefined;
  await payment.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'payment.reversal_request',
    entity: 'Payment',
    entityId: payment.id,
    diff: { receiptNo: payment.receiptNo, reason: payment.reversalRequestReason },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializePayments([payment]);
  return serialized!;
}

export async function approvePaymentReversal(
  paymentId: string,
  reasonInput: string | undefined,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<{
  reversalPayment: SerializedPayment;
  originalPayment: SerializedPayment;
  invoice: SerializedInvoice;
  installmentPlan: SerializedInstallmentPlan | null;
}> {
  const now = new Date();
  const paidDateIST = getISTDateKey(now);
  const fy = getFinancialYear(now);
  const receiptCounterKey = `receipt:${fy}`;

  await ensureDefaultClinicSettings();
  await ensureCounterDoc(receiptCounterKey);

  const originalMeta = await Payment.findById(paymentId).select('invoiceId');
  if (!originalMeta) {
    throw new NotFoundError('Payment not found');
  }
  const payLockKey = `invoice_pay_lock:${String(originalMeta.invoiceId)}`;
  await ensureCounterDoc(payLockKey);

  const txResult = await withTransaction(async (session) => {
    await nextSequence(payLockKey, session);

    const original = await Payment.findById(paymentId, null, { session });
    if (!original) {
      throw new NotFoundError('Payment not found');
    }
    if (original.amountPaise <= 0 || original.reversalOf) {
      throw new BadRequestError('Cannot reverse a reversal entry');
    }

    const existingReversal = await Payment.findOne({ reversalOf: original._id }, null, {
      session,
    });
    if (existingReversal) {
      throw new ConflictError('Payment has already been reversed', undefined, 'ALREADY_REVERSED');
    }

    const reason = (reasonInput ?? original.reversalRequestReason ?? '').trim();
    if (!reason) {
      throw new BadRequestError('A reason is required to approve a payment reversal');
    }

    const invoice = await Invoice.findById(original.invoiceId, null, { session });
    if (!invoice) {
      throw new NotFoundError('Linked invoice not found');
    }

    const settings = await ClinicSettings.findOne({ singletonKey: 'default' }, null, { session });
    const prefix = settings?.receiptPrefix || 'REC';
    const seq = await nextSequence(receiptCounterKey, session);
    const receiptNo = `${prefix}/${fy}/${String(seq).padStart(4, '0')}`;

    const reversalDocs = await Payment.create(
      [
        {
          receiptNo,
          financialYear: fy,
          invoiceId: original.invoiceId,
          patientId: original.patientId,
          amountPaise: -original.amountPaise,
          mode: original.mode,
          reference: original.reference,
          note: `Reversal of ${original.receiptNo}: ${reason}`,
          receivedBy: new mongoose.Types.ObjectId(actor.id),
          paidAt: now,
          paidDateIST,
          reversalOf: original._id,
          reversalReason: reason,
          approvedBy: new mongoose.Types.ObjectId(actor.id),
          reversalRequestStatus: 'none',
        },
      ],
      { session },
    );

    original.reversalRequestStatus = 'approved';
    if (!original.reversalRequestReason) {
      original.reversalRequestReason = reason;
    }
    await original.save({ session });

    const updatedPlan = await reconcileInstallmentPlanForInvoice(invoice._id, session, now);

    return {
      reversalDoc: reversalDocs[0]!,
      originalDoc: original,
      invoice,
      updatedPlan,
      reason,
    };
  });

  await generateAndAttachReceiptPdf(txResult.reversalDoc);

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'payment.reverse',
    entity: 'Payment',
    entityId: txResult.reversalDoc.id,
    diff: {
      reversalOfId: txResult.originalDoc.id,
      originalReceiptNo: txResult.originalDoc.receiptNo,
      reversalReceiptNo: txResult.reversalDoc.receiptNo,
      amountPaise: txResult.reversalDoc.amountPaise,
      reason: txResult.reason,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [[reversalPayment], [originalPayment], [invoice], serializedPlanList] = await Promise.all([
    serializePayments([txResult.reversalDoc]),
    serializePayments([txResult.originalDoc]),
    serializeInvoices([txResult.invoice]),
    txResult.updatedPlan ? serializeInstallmentPlans([txResult.updatedPlan]) : Promise.resolve([]),
  ]);

  return {
    reversalPayment: reversalPayment!,
    originalPayment: originalPayment!,
    invoice: invoice!,
    installmentPlan: serializedPlanList[0] ?? null,
  };
}

export async function rejectPaymentReversal(
  paymentId: string,
  reason: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedPayment> {
  const payment = await Payment.findById(paymentId);
  if (!payment) {
    throw new NotFoundError('Payment not found');
  }
  if (payment.reversalRequestStatus !== 'pending') {
    throw new ConflictError('Payment does not have a pending reversal request');
  }

  payment.reversalRequestStatus = 'rejected';
  payment.reversalRejectedBy = new mongoose.Types.ObjectId(actor.id);
  payment.reversalRejectedAt = new Date();
  payment.reversalRejectionReason = reason.trim();
  await payment.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'payment.reversal_reject',
    entity: 'Payment',
    entityId: payment.id,
    diff: { receiptNo: payment.receiptNo, reason: payment.reversalRejectionReason },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializePayments([payment]);
  return serialized!;
}

export async function softDeletePayment(
  paymentId: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<void> {
  const paymentMeta = await Payment.findById(paymentId).select('invoiceId');
  if (!paymentMeta) {
    throw new NotFoundError('Payment not found');
  }
  const payLockKey = `invoice_pay_lock:${String(paymentMeta.invoiceId)}`;
  await ensureCounterDoc(payLockKey);

  await withTransaction(async (session) => {
    await nextSequence(payLockKey, session);
    const payment = await Payment.findById(paymentId, null, { session });
    if (!payment) {
      throw new NotFoundError('Payment not found');
    }

    const linkedReversal = await Payment.findOne({ reversalOf: payment._id }, null, { session });
    if (linkedReversal) {
      throw new ConflictError(
        'Cannot soft-delete a payment that has an active reversal entry; soft-delete its reversal first',
        undefined,
        'PAYMENT_HAS_REVERSAL',
      );
    }

    if (payment.reversalOf) {
      const original = await Payment.findById(payment.reversalOf, null, { session });
      if (original && original.reversalRequestStatus === 'approved') {
        original.reversalRequestStatus = 'none';
        original.reversalRequestedBy = undefined;
        original.reversalRequestedAt = undefined;
        original.reversalRequestReason = undefined;
        await original.save({ session });
      }
    }

    await markSoftDeleted(payment, actor.id, session);
    await reconcileInstallmentPlanForInvoice(payment.invoiceId, session, new Date());
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'payment.soft_delete',
    entity: 'Payment',
    entityId: paymentId,
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });
}

export async function listPayments(query: {
  patientId?: string;
  invoiceId?: string;
  reversalStatus?: ReversalRequestStatus;
  dateIST?: string;
  page: number;
  limit: number;
}) {
  const filter: Record<string, unknown> = {};
  if (query.patientId) filter.patientId = new mongoose.Types.ObjectId(query.patientId);
  if (query.invoiceId) filter.invoiceId = new mongoose.Types.ObjectId(query.invoiceId);
  if (query.reversalStatus) filter.reversalRequestStatus = query.reversalStatus;
  if (query.dateIST) filter.paidDateIST = query.dateIST;

  const skip = (query.page - 1) * query.limit;
  const [docs, total] = await Promise.all([
    Payment.find(filter).sort({ paidAt: -1, createdAt: -1 }).skip(skip).limit(query.limit),
    Payment.countDocuments(filter),
  ]);

  return {
    payments: await serializePayments(docs),
    total,
    page: query.page,
    limit: query.limit,
  };
}

export async function listInstallmentPlans(query: { patientId?: string; invoiceId?: string }) {
  const filter: Record<string, unknown> = {};
  if (query.patientId) filter.patientId = new mongoose.Types.ObjectId(query.patientId);
  if (query.invoiceId) filter.invoiceId = new mongoose.Types.ObjectId(query.invoiceId);

  const docs = await InstallmentPlan.find(filter).sort({ createdAt: -1 });
  return {
    installmentPlans: await serializeInstallmentPlans(docs),
  };
}

export async function getPaymentsSummary(dateIST?: string) {
  const targetDateIST = dateIST ?? getISTDateKey(new Date());

  const [todayPayments, activeInvoices, allPayments, pendingReversalCount] = await Promise.all([
    Payment.find({ paidDateIST: targetDateIST }).select('amountPaise mode'),
    Invoice.find({ status: { $in: ['draft', 'finalized'] } }).select(
      '_id kind creditNoteForInvoiceId totalPaise',
    ),
    Payment.aggregate<{ _id: Types.ObjectId; paidPaise: number }>([
      { $match: { isDeleted: { $ne: true } } },
      { $group: { _id: '$invoiceId', paidPaise: { $sum: '$amountPaise' } } },
    ]),
    Payment.countDocuments({ reversalRequestStatus: 'pending' }),
  ]);

  const byMode: Record<PaymentMode, number> = {
    cash: 0,
    upi: 0,
    card: 0,
    bank_transfer: 0,
    cheque: 0,
  };

  let todayTotalPaise = 0;
  let todayCount = 0;
  let todayReversalCount = 0;

  for (const p of todayPayments) {
    byMode[p.mode] = (byMode[p.mode] ?? 0) + p.amountPaise;
    todayTotalPaise += p.amountPaise;
    if (p.amountPaise > 0) todayCount += 1;
    else todayReversalCount += 1;
  }

  const creditedIds = new Set<string>(
    activeInvoices
      .filter((inv) => inv.kind === 'credit_note' && inv.creditNoteForInvoiceId)
      .map((inv) => String(inv.creditNoteForInvoiceId)),
  );

  const paidByInvoice = new Map<string, number>(
    allPayments.map((r) => [String(r._id), r.paidPaise]),
  );
  let totalOutstandingPaise = 0;
  for (const inv of activeInvoices) {
    if (inv.kind === 'credit_note' || creditedIds.has(inv.id)) continue;
    const paid = Math.max(0, paidByInvoice.get(inv.id) ?? 0);
    totalOutstandingPaise += Math.max(0, inv.totalPaise - paid);
  }

  return {
    dateIST: targetDateIST,
    todayTotalPaise,
    todayCount,
    todayReversalCount,
    byMode,
    totalOutstandingPaise,
    pendingReversalCount,
  };
}

export async function getOverdueInstallments(referenceDate: Date = new Date()): Promise<{
  dateIST: string;
  items: OverdueInstallmentEntry[];
}> {
  const todayIST = getISTDateKey(referenceDate);
  const plans = await InstallmentPlan.find({ 'schedule.dueDateIST': { $lt: todayIST } });

  if (plans.length === 0) {
    return { dateIST: todayIST, items: [] };
  }

  const invoiceIds = Array.from(new Set(plans.map((p) => String(p.invoiceId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const patientIds = Array.from(new Set(plans.map((p) => String(p.patientId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );

  const [invoices, creditNotes, patients] = await Promise.all([
    Invoice.find({ _id: { $in: invoiceIds }, status: { $ne: 'cancelled' } }).select(
      'invoiceNo kind',
    ),
    Invoice.find({
      kind: 'credit_note',
      creditNoteForInvoiceId: { $in: invoiceIds },
    }).select('creditNoteForInvoiceId'),
    Patient.find({ _id: { $in: patientIds } })
      .setOptions({ includeDeleted: true })
      .select('name uhid mobile'),
  ]);

  const creditedSet = new Set(creditNotes.map((cn) => String(cn.creditNoteForInvoiceId)));
  const invoiceMap = new Map(
    invoices
      .filter((i) => i.kind !== 'credit_note' && !creditedSet.has(i.id))
      .map((i) => [i.id, i]),
  );
  const patientMap = new Map(patients.map((p) => [p.id, p]));

  const items: OverdueInstallmentEntry[] = [];
  for (const plan of plans) {
    const inv = invoiceMap.get(String(plan.invoiceId));
    const patient = patientMap.get(String(plan.patientId));
    if (!inv || !patient) continue;

    const sorted = [...plan.schedule].sort((a, b) => a.sequence - b.sequence);
    for (const row of sorted) {
      if (row.dueDateIST < todayIST && row.paidPaise < row.amountPaise) {
        items.push({
          installmentPlanId: plan.id,
          scheduleItemId: String(row._id),
          sequence: row.sequence,
          dueDateIST: row.dueDateIST,
          daysOverdue: Math.max(1, diffISTDays(row.dueDateIST, todayIST)),
          amountPaise: row.amountPaise,
          paidPaise: row.paidPaise,
          remainingPaise: row.amountPaise - row.paidPaise,
          invoiceId: inv.id,
          invoiceRef: buildInvoiceRef(inv),
          patientId: patient.id,
          patientName: patient.name,
          patientUhid: patient.uhid,
          patientMobile: patient.mobile,
        });
      }
    }
  }

  items.sort((a, b) => b.daysOverdue - a.daysOverdue || a.sequence - b.sequence);
  return { dateIST: todayIST, items };
}

export async function buildFrozenSnapshot(
  invoice: InvoiceDocument,
  session: ClientSession,
): Promise<InvoiceFrozenSnapshot> {
  const [settings, patient, doctor] = await Promise.all([
    ClinicSettings.findOne({ singletonKey: 'default' }, null, { session }),
    Patient.findById(invoice.patientId, null, { session }).setOptions({ includeDeleted: true }),
    invoice.doctorId
      ? User.findById(invoice.doctorId, null, { session }).setOptions({ includeDeleted: true })
      : Promise.resolve(null),
  ]);

  if (!patient) {
    throw new NotFoundError('Patient linked to invoice not found');
  }

  const ageYears = computeDisplayAgeYears(patient.dob, patient.ageYears);

  return {
    clinic: {
      name: settings?.name || 'Arogya Outpatient Clinic',
      address: settings?.address ?? '',
      phone: settings?.phone ?? '',
      registrationNo: settings?.registrationNo ?? '',
      gstin: settings?.gstin || undefined,
      logoKey: settings?.logoKey || undefined,
      stampKey: settings?.stampKey || undefined,
    },
    ...(doctor
      ? {
          doctor: {
            id: doctor._id,
            name: doctor.name,
            speciality: doctor.doctorProfile?.speciality || undefined,
            registrationNo: doctor.doctorProfile?.registrationNo || undefined,
            signatureKey: doctor.doctorProfile?.signatureKey || undefined,
            allowSignatureOnBills: Boolean(doctor.doctorProfile?.allowSignatureOnBills),
          },
        }
      : {}),
    patient: {
      name: patient.name,
      uhid: patient.uhid,
      ...(ageYears !== null ? { ageYears } : {}),
      gender: patient.gender,
      mobile: patient.mobile,
    },
  };
}

export async function finalizeInvoice(
  invoiceId: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
  originOverride?: string,
): Promise<{
  invoice: SerializedInvoice;
  verificationPath: string;
  qrDataUrl: string;
}> {
  const now = new Date();
  const fy = getFinancialYear(now);
  const invoiceCounterKey = `invoice:${fy}`;
  const payLockKey = `invoice_pay_lock:${invoiceId}`;

  await ensureDefaultClinicSettings();
  await Promise.all([ensureCounterDoc(invoiceCounterKey), ensureCounterDoc(payLockKey)]);

  const finalized = await withTransaction(async (session) => {
    await nextSequence(payLockKey, session);

    const invoice = await Invoice.findById(invoiceId, null, { session });
    if (!invoice) {
      throw new NotFoundError('Invoice not found');
    }
    if (invoice.kind === 'credit_note') {
      throw new ConflictError(
        'Credit notes are already issued in finalized state',
        undefined,
        'INVOICE_LOCKED',
      );
    }
    if (invoice.status !== 'draft') {
      throw new ConflictError(
        `Invoice is already ${invoice.status} and cannot be finalized again`,
        undefined,
        'INVOICE_LOCKED',
      );
    }

    const settings = await ClinicSettings.findOne({ singletonKey: 'default' }, null, { session });
    const prefix = settings?.invoicePrefix || 'INV';
    const seq = await nextSequence(invoiceCounterKey, session);
    const invoiceNo = `${prefix}/${fy}/${String(seq).padStart(4, '0')}`;
    const verificationToken = crypto.randomBytes(24).toString('base64url');
    const snapshot = await buildFrozenSnapshot(invoice, session);

    invoice.financialYear = fy;
    invoice.invoiceNo = invoiceNo;
    invoice.status = 'finalized';
    invoice.finalizedAt = now;
    invoice.finalizedBy = new mongoose.Types.ObjectId(actor.id);
    invoice.verificationToken = verificationToken;
    invoice.snapshot = snapshot;

    await invoice.save({ session });
    return invoice;
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'invoice.finalize',
    entity: 'Invoice',
    entityId: finalized.id,
    diff: {
      invoiceNo: finalized.invoiceNo,
      totalPaise: finalized.totalPaise,
      financialYear: finalized.financialYear,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [[serialized], qrAssets] = await Promise.all([
    serializeInvoices([finalized]),
    generateQrAssets(finalized.verificationToken, originOverride),
  ]);

  return {
    invoice: serialized!,
    verificationPath: `/verify/${finalized.verificationToken}`,
    qrDataUrl: qrAssets.qrDataUri ?? '',
  };
}

export async function issueCreditNote(
  invoiceId: string,
  input: {
    reason: string;
    createReplacement?: boolean;
    replacementItems?: DraftInvoiceItemInput[];
    replacementInvoiceDiscountPaise?: number;
    replacementNotes?: string;
    replacementDoctorId?: string;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
  originOverride?: string,
): Promise<{
  creditNote: SerializedInvoice;
  originalInvoice: SerializedInvoice;
  replacementInvoice: SerializedInvoice | null;
  qrDataUrl: string;
}> {
  const reason = input.reason.trim();
  if (reason.length < 3) {
    throw new BadRequestError('Credit note reason must be at least 3 characters');
  }

  let replacementComputed: ReturnType<typeof computeInvoiceTotals> | null = null;
  if (input.replacementItems) {
    const resolvedItems = await resolveLineItemsWithCatalog(input.replacementItems);
    replacementComputed = computeInvoiceTotals(
      resolvedItems,
      input.replacementInvoiceDiscountPaise ?? 0,
    );
  }

  if (input.replacementDoctorId) {
    const docUser = await User.findById(input.replacementDoctorId).select('_id roles');
    if (!docUser || !docUser.roles.includes('doctor')) {
      throw new NotFoundError('Replacement doctor not found');
    }
  }

  const now = new Date();
  const fy = getFinancialYear(now);
  const cnCounterKey = `credit_note:${fy}`;
  const payLockKey = `invoice_pay_lock:${invoiceId}`;

  await ensureDefaultClinicSettings();
  await Promise.all([ensureCounterDoc(cnCounterKey), ensureCounterDoc(payLockKey)]);

  const shouldCreateReplacement =
    input.createReplacement ?? Boolean(input.replacementItems && input.replacementItems.length > 0);

  const txResult = await withTransaction(async (session) => {
    await nextSequence(payLockKey, session);

    const original = await Invoice.findById(invoiceId, null, { session });
    if (!original) {
      throw new NotFoundError('Invoice not found');
    }
    if (original.kind === 'credit_note') {
      throw new ConflictError(
        'Cannot issue a credit note against another credit note',
        undefined,
        'CANNOT_CREDIT_CREDIT_NOTE',
      );
    }
    if (original.status !== 'finalized') {
      throw new ConflictError(
        'Credit notes can only be issued for finalized invoices',
        undefined,
        'INVOICE_NOT_FINALIZED',
      );
    }

    const existingCn = await Invoice.findOne(
      { kind: 'credit_note', creditNoteForInvoiceId: original._id },
      null,
      { session },
    );
    if (existingCn) {
      throw new ConflictError(
        `A credit note (${existingCn.invoiceNo}) has already been issued for this invoice`,
        { creditNoteId: existingCn.id, creditNoteNo: existingCn.invoiceNo },
        'CREDIT_NOTE_EXISTS',
      );
    }

    const seq = await nextSequence(cnCounterKey, session);
    const cnNo = `CN/${fy}/${String(seq).padStart(4, '0')}`;
    const verificationToken = crypto.randomBytes(24).toString('base64url');
    const snapshot = original.snapshot ?? (await buildFrozenSnapshot(original, session));

    const [creditNote] = await Invoice.create(
      [
        {
          kind: 'credit_note',
          invoiceNo: cnNo,
          financialYear: fy,
          patientId: original.patientId,
          visitId: original.visitId,
          planId: original.planId,
          dispenseId: original.dispenseId,
          doctorId: original.doctorId,
          items: original.items,
          subtotalPaise: original.subtotalPaise,
          invoiceDiscountPaise: original.invoiceDiscountPaise,
          discountPaise: original.discountPaise,
          taxPaise: original.taxPaise,
          totalPaise: original.totalPaise,
          notes: `Credit Note for ${original.invoiceNo ?? original.id}: ${reason}`,
          status: 'finalized',
          finalizedAt: now,
          finalizedBy: new mongoose.Types.ObjectId(actor.id),
          verificationToken,
          snapshot,
          creditNoteForInvoiceId: original._id,
          creditNoteReason: reason,
          createdBy: new mongoose.Types.ObjectId(actor.id),
        },
      ],
      { session },
    );

    let replacementInvoice: InvoiceDocument | null = null;
    if (shouldCreateReplacement) {
      const replacementItems = replacementComputed
        ? replacementComputed.items.map((item) => ({
            ...(item.serviceId ? { serviceId: new mongoose.Types.ObjectId(item.serviceId) } : {}),
            ...(item.medicineId
              ? { medicineId: new mongoose.Types.ObjectId(item.medicineId) }
              : {}),
            description: item.description,
            quantity: item.quantity,
            ratePaise: item.ratePaise,
            discountPaise: item.discountPaise,
            taxPct: item.taxPct,
            taxPaise: item.taxPaise,
            amountPaise: item.amountPaise,
          }))
        : original.items;

      const repDoctorId = input.replacementDoctorId
        ? new mongoose.Types.ObjectId(input.replacementDoctorId)
        : original.doctorId;

      const repDocs = await Invoice.create(
        [
          {
            kind: 'invoice',
            financialYear: fy,
            patientId: original.patientId,
            visitId: original.visitId,
            planId: original.planId,
            dispenseId: original.dispenseId,
            doctorId: repDoctorId,
            items: replacementItems,
            subtotalPaise: replacementComputed
              ? replacementComputed.subtotalPaise
              : original.subtotalPaise,
            invoiceDiscountPaise: replacementComputed
              ? (input.replacementInvoiceDiscountPaise ?? 0)
              : original.invoiceDiscountPaise,
            discountPaise: replacementComputed
              ? replacementComputed.discountPaise
              : original.discountPaise,
            taxPaise: replacementComputed ? replacementComputed.taxPaise : original.taxPaise,
            totalPaise: replacementComputed ? replacementComputed.totalPaise : original.totalPaise,
            notes:
              input.replacementNotes?.trim() ||
              `Replacement invoice for ${original.invoiceNo ?? original.id}`,
            status: 'draft',
            replacesInvoiceId: original._id,
            createdBy: new mongoose.Types.ObjectId(actor.id),
          },
        ],
        { session },
      );
      replacementInvoice = repDocs[0]!;
    }

    return { creditNote: creditNote!, original, replacementInvoice };
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'invoice.credit_note',
    entity: 'Invoice',
    entityId: txResult.creditNote.id,
    diff: {
      creditNoteNo: txResult.creditNote.invoiceNo,
      forInvoiceId: txResult.original.id,
      forInvoiceNo: txResult.original.invoiceNo,
      reason,
      replacementInvoiceId: txResult.replacementInvoice?.id ?? null,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  if (txResult.replacementInvoice) {
    await recordAudit({
      actorId: actor.id,
      actorRoles: actor.roles,
      action: 'invoice.create',
      entity: 'Invoice',
      entityId: txResult.replacementInvoice.id,
      diff: {
        replacesInvoiceId: txResult.original.id,
        totalPaise: txResult.replacementInvoice.totalPaise,
      },
      ip: auditMeta.ip,
      userAgent: auditMeta.userAgent,
    });
  }

  const docsToSerialize = txResult.replacementInvoice
    ? [txResult.creditNote, txResult.original, txResult.replacementInvoice]
    : [txResult.creditNote, txResult.original];

  const [serializedList, qrAssets] = await Promise.all([
    serializeInvoices(docsToSerialize),
    generateQrAssets(txResult.creditNote.verificationToken, originOverride),
  ]);

  return {
    creditNote: serializedList[0]!,
    originalInvoice: serializedList[1]!,
    replacementInvoice: serializedList[2] ?? null,
    qrDataUrl: qrAssets.qrDataUri ?? '',
  };
}

export async function softDeleteInvoice(
  invoiceId: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<void> {
  const lockKey = `invoice_pay_lock:${invoiceId}`;
  await ensureCounterDoc(lockKey);

  const invoiceRefText = await withTransaction(async (session) => {
    await nextSequence(lockKey, session);

    const invoice = await Invoice.findById(invoiceId, null, { session });
    if (!invoice) {
      throw new NotFoundError('Invoice not found');
    }
    if (invoice.status === 'finalized') {
      throw new ConflictError(
        'Finalized invoices cannot be deleted; issue a credit note instead',
        undefined,
        'INVOICE_LOCKED',
      );
    }
    if (invoice.dispenseId) {
      const linkedDispense = await MedicineDispense.findOne(
        { _id: invoice.dispenseId, status: 'dispensed' },
        { _id: 1, dispenseNo: 1 },
        { session },
      );
      if (linkedDispense) {
        throw new ConflictError(
          `Cancel medicine dispense ${linkedDispense.dispenseNo} before deleting this invoice`,
          { dispenseId: linkedDispense.id },
          'DISPENSE_LINKED',
        );
      }
    }

    const [paymentCount, planCount] = await Promise.all([
      Payment.countDocuments({ invoiceId: invoice._id }, { session }),
      InstallmentPlan.countDocuments({ invoiceId: invoice._id }, { session }),
    ]);
    if (paymentCount > 0) {
      throw new ConflictError(
        'Cannot soft-delete an invoice that has recorded payments',
        undefined,
        'INVOICE_HAS_PAYMENTS',
      );
    }
    if (planCount > 0) {
      throw new ConflictError(
        'Cannot soft-delete an invoice with an active installment plan',
        undefined,
        'INVOICE_HAS_INSTALLMENT_PLAN',
      );
    }

    await markSoftDeleted(invoice, actor.id, session);
    return buildInvoiceRef(invoice);
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'invoice.soft_delete',
    entity: 'Invoice',
    entityId: invoiceId,
    diff: { invoiceRef: invoiceRefText },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });
}

export async function verifyInvoiceByToken(token: string): Promise<{
  verified: true;
  kind: InvoiceKind;
  invoiceNo: string;
  dateIST: string;
  finalizedAt: string;
  totalPaise: number;
  clinicName: string;
}> {
  const invoice = await Invoice.findOne({
    verificationToken: token,
    status: 'finalized',
  }).select('kind invoiceNo finalizedAt createdAt totalPaise snapshot.clinic.name');

  if (!invoice || !invoice.invoiceNo) {
    throw new NotFoundError('Invoice verification record not found');
  }

  let clinicName = invoice.snapshot?.clinic?.name;
  if (!clinicName) {
    const { settings } = await ensureDefaultClinicSettings();
    clinicName = settings.name;
  }

  const issuedAt = invoice.finalizedAt ?? invoice.createdAt;
  return {
    verified: true,
    kind: invoice.kind ?? 'invoice',
    invoiceNo: invoice.invoiceNo,
    dateIST: formatDateDDMMYYYY(issuedAt),
    finalizedAt: issuedAt.toISOString(),
    totalPaise: invoice.totalPaise,
    clinicName,
  };
}

export async function getInvoicePdfBuffer(
  invoiceId: string,
  options?: {
    duplicate?: boolean;
    preview?: boolean;
    originOverride?: string;
  },
): Promise<{
  buffer: Buffer;
  invoiceNo: string;
  isDuplicate: boolean;
  engine: 'puppeteer' | 'pdfkit';
}> {
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) {
    throw new NotFoundError('Invoice not found');
  }

  const [payments, linkedCn, origInv] = await Promise.all([
    Payment.find({ invoiceId: invoice._id }).sort({ paidAt: 1, createdAt: 1 }),
    Invoice.findOne({ kind: 'credit_note', creditNoteForInvoiceId: invoice._id }).select(
      'invoiceNo',
    ),
    invoice.creditNoteForInvoiceId
      ? Invoice.findById(invoice.creditNoteForInvoiceId)
          .setOptions({ includeDeleted: true })
          .select('invoiceNo')
      : Promise.resolve(null),
  ]);

  let clinicMeta: {
    name: string;
    address: string;
    phone: string;
    registrationNo: string;
    gstin?: string;
    logoKey?: string;
    stampKey?: string;
  };
  let patientMeta: {
    name: string;
    uhid: string;
    ageYears?: number | null;
    gender: string;
    mobile: string;
  };
  let doctorMeta: {
    name: string;
    speciality?: string;
    registrationNo?: string;
    signatureKey?: string;
    allowSignatureOnBills: boolean;
  } | null;

  if (invoice.snapshot) {
    clinicMeta = invoice.snapshot.clinic;
    patientMeta = invoice.snapshot.patient;
    doctorMeta = invoice.snapshot.doctor ?? null;
  } else {
    const [{ settings }, patient, doctor] = await Promise.all([
      ensureDefaultClinicSettings(),
      Patient.findById(invoice.patientId).setOptions({ includeDeleted: true }),
      invoice.doctorId
        ? User.findById(invoice.doctorId).setOptions({ includeDeleted: true })
        : Promise.resolve(null),
    ]);
    clinicMeta = {
      name: settings.name,
      address: settings.address ?? '',
      phone: settings.phone ?? '',
      registrationNo: settings.registrationNo ?? '',
      gstin: settings.gstin || undefined,
      logoKey: settings.logoKey || undefined,
      stampKey: settings.stampKey || undefined,
    };
    patientMeta = {
      name: patient?.name ?? 'Patient',
      uhid: patient?.uhid ?? '',
      ageYears: patient ? computeDisplayAgeYears(patient.dob, patient.ageYears) : null,
      gender: patient?.gender ?? '',
      mobile: patient?.mobile ?? '',
    };
    doctorMeta = doctor
      ? {
          name: doctor.name,
          speciality: doctor.doctorProfile?.speciality || undefined,
          registrationNo: doctor.doctorProfile?.registrationNo || undefined,
          signatureKey: doctor.doctorProfile?.signatureKey || undefined,
          allowSignatureOnBills: Boolean(doctor.doctorProfile?.allowSignatureOnBills),
        }
      : null;
  }

  const allowDoctorSig = Boolean(doctorMeta && doctorMeta.allowSignatureOnBills);
  const [logoAsset, stampAsset, sigAsset, qrAssets] = await Promise.all([
    loadImageAsset(clinicMeta.logoKey),
    loadImageAsset(clinicMeta.stampKey),
    allowDoctorSig ? loadImageAsset(doctorMeta?.signatureKey) : Promise.resolve(null),
    generateQrAssets(invoice.verificationToken, options?.originOverride),
  ]);

  const paidPaise = Math.max(
    0,
    payments.reduce((sum, p) => sum + p.amountPaise, 0),
  );
  const kind: InvoiceKind = invoice.kind ?? 'invoice';
  const balancePaise =
    kind === 'credit_note' || Boolean(linkedCn) ? 0 : Math.max(0, invoice.totalPaise - paidPaise);
  const paymentStatus: PaymentLabelStatus =
    balancePaise === 0 ? 'PAID' : paidPaise > 0 ? 'PARTLY PAID' : 'DUE';

  const isDuplicate =
    invoice.status === 'finalized' &&
    ((invoice.pdfPrintCount ?? 0) >= 1 || Boolean(options?.duplicate));

  const lineDiscountSum = invoice.items.reduce((sum, item) => sum + item.discountPaise, 0);
  const invoiceDiscountPaise =
    invoice.invoiceDiscountPaise ?? Math.max(0, invoice.discountPaise - lineDiscountSum);
  const invoiceNo = buildInvoiceRef(invoice);

  const pdfInput: InvoicePdfInput = {
    kind,
    status: invoice.status,
    isDuplicate,
    hasCreditNote: Boolean(linkedCn),
    creditNoteNo: linkedCn?.invoiceNo ?? undefined,
    invoiceNo,
    issuedAt: invoice.finalizedAt ?? invoice.createdAt,
    creditNoteForInvoiceNo: origInv?.invoiceNo ?? undefined,
    creditNoteReason: invoice.creditNoteReason ?? undefined,
    clinic: {
      name: clinicMeta.name,
      address: clinicMeta.address,
      phone: clinicMeta.phone,
      registrationNo: clinicMeta.registrationNo,
      gstin: clinicMeta.gstin,
      logoDataUri: logoAsset?.dataUri,
      logoBuffer: logoAsset?.buffer,
      stampDataUri: stampAsset?.dataUri,
      stampBuffer: stampAsset?.buffer,
    },
    patient: patientMeta,
    doctor: doctorMeta
      ? {
          name: doctorMeta.name,
          speciality: doctorMeta.speciality,
          registrationNo: doctorMeta.registrationNo,
          signatureDataUri: allowDoctorSig ? sigAsset?.dataUri : undefined,
          signatureBuffer: allowDoctorSig ? sigAsset?.buffer : undefined,
          allowSignatureOnBills: allowDoctorSig,
        }
      : null,
    items: invoice.items.map((item) => ({
      description: item.description,
      quantity: item.quantity,
      ratePaise: item.ratePaise,
      discountPaise: item.discountPaise,
      taxPct: item.taxPct,
      taxPaise: item.taxPaise,
      amountPaise: item.amountPaise,
    })),
    subtotalPaise: invoice.subtotalPaise,
    invoiceDiscountPaise,
    discountPaise: invoice.discountPaise,
    taxPaise: invoice.taxPaise,
    totalPaise: invoice.totalPaise,
    payments: payments.map((p) => ({
      receiptNo: p.receiptNo,
      paidAt: p.paidAt,
      mode: p.mode,
      reference: p.reference ?? undefined,
      amountPaise: p.amountPaise,
    })),
    paidPaise,
    balancePaise,
    paymentStatus,
    notes: invoice.notes ?? undefined,
    verificationUrl: qrAssets.verificationUrl,
    qrDataUri: qrAssets.qrDataUri,
    qrBuffer: qrAssets.qrBuffer,
  };

  const { buffer, engine } = await generateInvoicePdf(pdfInput);

  if (invoice.status === 'finalized' && !options?.preview) {
    let pdfKey: string | undefined;
    try {
      const saved = await saveGeneratedPdfBuffer(buffer);
      pdfKey = saved.storageKey;
    } catch (err) {
      logger.warn('Could not store invoice PDF copy', {
        invoiceId: invoice.id,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
    await Invoice.updateOne(
      { _id: invoice._id },
      {
        $inc: { pdfPrintCount: 1 },
        $set: {
          lastPrintedAt: new Date(),
          ...(pdfKey ? { pdfKey } : {}),
        },
      },
      { allowFinalizedPrintMeta: true } as Record<string, unknown>,
    );
  }

  return { buffer, invoiceNo, isDuplicate, engine };
}
