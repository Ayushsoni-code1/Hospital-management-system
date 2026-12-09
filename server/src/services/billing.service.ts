import mongoose, { type ClientSession, type Types } from 'mongoose';
import { withTransaction } from '../config/db.js';
import type { AuthPrincipal } from '../config/roles.js';
import { ClinicSettings } from '../models/ClinicSettings.js';
import { Counter, nextSequence } from '../models/Counter.js';
import {
  InstallmentPlan,
  type InstallmentFrequency,
  type InstallmentItemStatus,
  type InstallmentPlanDocument,
} from '../models/InstallmentPlan.js';
import { Invoice, type InvoiceDocument, type InvoiceStatus } from '../models/Invoice.js';
import {
  Payment,
  type PaymentDocument,
  type PaymentMode,
  type ReversalRequestStatus,
} from '../models/Payment.js';
import { Patient, type PatientDocument } from '../models/Patient.js';
import { Service } from '../models/Service.js';
import { TreatmentPlan } from '../models/TreatmentPlan.js';
import { User, type UserDocument } from '../models/User.js';
import { Visit } from '../models/Visit.js';
import { markSoftDeleted } from '../models/plugins/softDelete.js';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { computeInvoiceTotals, formatINR, type InvoiceItemInput } from '../utils/money.js';
import {
  addISTDays,
  addISTMonths,
  diffISTDays,
  getFinancialYear,
  getISTDateKey,
  istDateKeyToDate,
} from '../utils/time.js';
import { recordAudit } from './audit.service.js';
import { generatePaymentReceiptPdf, type ReceiptPdfInput } from './pdf.service.js';
import { ensureDefaultClinicSettings } from './seed.service.js';
import {
  createSignedReadUrl,
  readStoredObject,
  saveGeneratedPdfBuffer,
} from './storage.service.js';

export type PaymentLabelStatus = 'PAID' | 'PARTLY PAID' | 'DUE';

export interface SerializedInvoiceItem {
  serviceId: string | null;
  description: string;
  quantity: number;
  ratePaise: number;
  discountPaise: number;
  taxPct: number;
  taxPaise: number;
  amountPaise: number;
}

export interface SerializedInvoice {
  id: string;
  invoiceNo: string | null;
  invoiceRef: string;
  financialYear: string;
  patientId: string;
  visitId: string | null;
  planId: string | null;
  doctorId: string | null;
  items: SerializedInvoiceItem[];
  subtotalPaise: number;
  invoiceDiscountPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  paidPaise: number;
  balancePaise: number;
  paymentStatus: PaymentLabelStatus;
  notes: string;
  status: InvoiceStatus;
  finalizedAt: string | null;
  hasInstallmentPlan: boolean;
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

async function ensureCounterDoc(key: string): Promise<void> {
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

export async function serializeInvoices(invoices: InvoiceDocument[]): Promise<SerializedInvoice[]> {
  if (invoices.length === 0) return [];

  const invoiceIds = invoices.map((i) => i._id);
  const patientIds = Array.from(new Set(invoices.map((i) => String(i.patientId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const doctorIds = Array.from(
    new Set(invoices.map((i) => (i.doctorId ? String(i.doctorId) : '')).filter(Boolean)),
  ).map((id) => new mongoose.Types.ObjectId(id));

  const [patients, doctors, paymentSums, plans] = await Promise.all([
    Patient.find({ _id: { $in: patientIds } })
      .setOptions({ includeDeleted: true })
      .select('uhid name mobile'),
    doctorIds.length > 0
      ? User.find({ _id: { $in: doctorIds } })
          .setOptions({ includeDeleted: true })
          .select('name')
      : Promise.resolve([]),
    Payment.aggregate<{ _id: Types.ObjectId; paidPaise: number }>([
      { $match: { invoiceId: { $in: invoiceIds }, isDeleted: { $ne: true } } },
      { $group: { _id: '$invoiceId', paidPaise: { $sum: '$amountPaise' } } },
    ]),
    InstallmentPlan.find({ invoiceId: { $in: invoiceIds } }).select('invoiceId'),
  ]);

  const patientMap = new Map<string, PatientDocument>(patients.map((p) => [p.id, p]));
  const doctorMap = new Map<string, UserDocument>(doctors.map((d) => [d.id, d]));
  const paidMap = new Map<string, number>(
    paymentSums.map((row) => [String(row._id), row.paidPaise]),
  );
  const planSet = new Set<string>(plans.map((p) => String(p.invoiceId)));

  return invoices.map((inv) => {
    const pid = String(inv.patientId);
    const patient = patientMap.get(pid);
    const doctor = inv.doctorId ? doctorMap.get(String(inv.doctorId)) : undefined;
    const paidPaise = Math.max(0, paidMap.get(inv.id) ?? 0);
    const balancePaise = Math.max(0, inv.totalPaise - paidPaise);
    const paymentStatus: PaymentLabelStatus =
      inv.totalPaise > 0 && balancePaise === 0 ? 'PAID' : paidPaise > 0 ? 'PARTLY PAID' : 'DUE';
    const lineDiscountSum = inv.items.reduce((sum, item) => sum + item.discountPaise, 0);
    const invoiceDiscountPaise =
      inv.invoiceDiscountPaise ?? Math.max(0, inv.discountPaise - lineDiscountSum);

    return {
      id: inv.id,
      invoiceNo: inv.invoiceNo ?? null,
      invoiceRef: buildInvoiceRef(inv),
      financialYear: inv.financialYear,
      patientId: pid,
      visitId: inv.visitId ? String(inv.visitId) : null,
      planId: inv.planId ? String(inv.planId) : null,
      doctorId: inv.doctorId ? String(inv.doctorId) : null,
      items: inv.items.map((item) => ({
        serviceId: item.serviceId ? String(item.serviceId) : null,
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
      paidPaise,
      balancePaise,
      paymentStatus,
      notes: inv.notes ?? '',
      status: inv.status,
      finalizedAt: inv.finalizedAt ? inv.finalizedAt.toISOString() : null,
      hasInstallmentPlan: planSet.has(inv.id),
      patient: {
        id: pid,
        uhid: patient?.uhid ?? '',
        name: patient?.name ?? 'Unknown Patient',
        mobile: patient?.mobile ?? '',
      },
      doctor: doctor ? { id: doctor.id, name: doctor.name } : null,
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

export async function getInvoiceById(invoiceId: string) {
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) {
    throw new NotFoundError('Invoice not found');
  }
  const [payments, plan] = await Promise.all([
    Payment.find({ invoiceId: invoice._id }).sort({ paidAt: 1, createdAt: 1 }),
    InstallmentPlan.findOne({ invoiceId: invoice._id }),
  ]);

  const [serializedInv] = await serializeInvoices([invoice]);
  const serializedPayments = await serializePayments(payments);
  const serializedPlan = plan ? (await serializeInstallmentPlans([plan]))[0]! : null;

  return {
    invoice: serializedInv!,
    payments: serializedPayments,
    installmentPlan: serializedPlan,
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

async function generateAndAttachReceiptPdf(payment: PaymentDocument): Promise<void> {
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
    Invoice.find({ status: { $in: ['draft', 'finalized'] } }).select('_id totalPaise'),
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

  const paidByInvoice = new Map<string, number>(
    allPayments.map((r) => [String(r._id), r.paidPaise]),
  );
  let totalOutstandingPaise = 0;
  for (const inv of activeInvoices) {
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

  const [invoices, patients] = await Promise.all([
    Invoice.find({ _id: { $in: invoiceIds }, status: { $ne: 'cancelled' } }).select('invoiceNo'),
    Patient.find({ _id: { $in: patientIds } }).select('name uhid mobile'),
  ]);

  const invoiceMap = new Map(invoices.map((i) => [i.id, i]));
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
