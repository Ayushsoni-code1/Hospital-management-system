import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { withTransaction } from '../config/db.js';
import type { AuthPrincipal } from '../config/roles.js';
import { ClinicalNote, type PrescriptionLine } from '../models/ClinicalNote.js';
import { ClinicSettings } from '../models/ClinicSettings.js';
import { nextSequence } from '../models/Counter.js';
import { Invoice, type InvoiceDocument } from '../models/Invoice.js';
import { Medicine, type MedicineDocument, type MedicineUnit } from '../models/Medicine.js';
import {
  MedicineDispense,
  type DispenseStatus,
  type MedicineDispenseDocument,
} from '../models/MedicineDispense.js';
import { Patient } from '../models/Patient.js';
import { Payment, type PaymentMode } from '../models/Payment.js';
import { User } from '../models/User.js';
import { Visit } from '../models/Visit.js';
import { markSoftDeleted } from '../models/plugins/softDelete.js';
import { BadRequestError, ConflictError, NotFoundError } from '../utils/errors.js';
import {
  assertIntegerPaise,
  computeInvoiceTotals,
  formatINR,
  type InvoiceItemInput,
} from '../utils/money.js';
import { addISTDays, addISTMonths, getFinancialYear, getISTDateKey } from '../utils/time.js';
import { recordAudit } from './audit.service.js';
import {
  buildFrozenSnapshot,
  ensureCounterDoc,
  generateAndAttachReceiptPdf,
  generateQrAssets,
  serializeInvoices,
  serializePayments,
  type SerializedInvoice,
  type SerializedPayment,
} from './billing.service.js';
import { ensureDefaultClinicSettings } from './seed.service.js';

export interface SerializedMedicine {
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

export interface SerializedMedicineDispenseItem {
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

export interface SerializedMedicineDispense {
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
  items: SerializedMedicineDispenseItem[];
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

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function serializeMedicine(
  doc: MedicineDocument,
  referenceDate = new Date(),
): SerializedMedicine {
  const todayIST = getISTDateKey(referenceDate);
  const soonIST = addISTDays(todayIST, 30);
  const expiryDateIST = doc.expiryDate ? getISTDateKey(doc.expiryDate) : null;
  const isExpired = Boolean(expiryDateIST && expiryDateIST < todayIST);
  const isExpiringSoon = Boolean(
    expiryDateIST && expiryDateIST >= todayIST && expiryDateIST <= soonIST,
  );

  return {
    id: doc.id,
    name: doc.name,
    genericName: doc.genericName ?? '',
    batchNo: doc.batchNo ?? '',
    expiryDate: doc.expiryDate ? doc.expiryDate.toISOString() : null,
    expiryDateIST,
    unit: doc.unit,
    stockQty: doc.stockQty,
    reorderLevel: doc.reorderLevel,
    mrpPaise: doc.mrpPaise,
    taxPct: doc.taxPct,
    isActive: doc.isActive,
    isLowStock: doc.stockQty <= doc.reorderLevel,
    isExpired,
    isExpiringSoon,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export async function listMedicines(options?: {
  activeOnly?: boolean;
  lowStockOnly?: boolean;
  inStockOnly?: boolean;
  q?: string;
}): Promise<SerializedMedicine[]> {
  const filter: Record<string, unknown> = {};
  if (options?.activeOnly) {
    filter.isActive = true;
  }
  if (options?.inStockOnly) {
    filter.stockQty = { $gt: 0 };
  }
  const q = options?.q?.trim();
  if (q) {
    const safeRegex = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ name: safeRegex }, { genericName: safeRegex }, { batchNo: safeRegex }];
  }

  const docs = await Medicine.find(filter).sort({ isActive: -1, name: 1, expiryDate: 1 });
  const now = new Date();
  const serialized = docs.map((d) => serializeMedicine(d, now));
  if (options?.lowStockOnly) {
    return serialized.filter((m) => m.isLowStock);
  }
  return serialized;
}

export async function createMedicine(
  input: {
    name: string;
    genericName?: string;
    batchNo?: string;
    expiryDate?: Date;
    unit: MedicineUnit;
    stockQty: number;
    reorderLevel: number;
    mrpPaise: number;
    taxPct: number;
    isActive: boolean;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedMedicine> {
  assertIntegerPaise(input.mrpPaise, 'MRP');
  if (!Number.isInteger(input.stockQty) || input.stockQty < 0) {
    throw new BadRequestError('Stock quantity must be a non-negative integer');
  }
  if (!Number.isInteger(input.reorderLevel) || input.reorderLevel < 0) {
    throw new BadRequestError('Reorder level must be a non-negative integer');
  }

  const doc = await Medicine.create({
    name: input.name,
    genericName: input.genericName?.trim() || undefined,
    batchNo: input.batchNo?.trim() || undefined,
    expiryDate: input.expiryDate,
    unit: input.unit,
    stockQty: input.stockQty,
    reorderLevel: input.reorderLevel,
    mrpPaise: input.mrpPaise,
    taxPct: input.taxPct,
    isActive: input.isActive,
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'medicine.create',
    entity: 'Medicine',
    entityId: doc.id,
    diff: {
      name: doc.name,
      unit: doc.unit,
      stockQty: doc.stockQty,
      mrpPaise: doc.mrpPaise,
      isActive: doc.isActive,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  return serializeMedicine(doc);
}

export async function updateMedicine(
  id: string,
  input: {
    name?: string;
    genericName?: string | null;
    batchNo?: string | null;
    expiryDate?: Date | null;
    unit?: MedicineUnit;
    stockQty?: number;
    adjustStockDelta?: number;
    reorderLevel?: number;
    mrpPaise?: number;
    taxPct?: number;
    isActive?: boolean;
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedMedicine> {
  const doc = await Medicine.findById(id);
  if (!doc) {
    throw new NotFoundError('Medicine not found');
  }

  const changedFields: string[] = [];
  if (input.name !== undefined) {
    doc.name = input.name;
    changedFields.push('name');
  }
  if (input.genericName !== undefined) {
    doc.genericName =
      input.genericName === null || input.genericName === '' ? undefined : input.genericName;
    changedFields.push('genericName');
  }
  if (input.batchNo !== undefined) {
    doc.batchNo = input.batchNo === null || input.batchNo === '' ? undefined : input.batchNo;
    changedFields.push('batchNo');
  }
  if (input.expiryDate !== undefined) {
    doc.expiryDate = input.expiryDate === null ? undefined : input.expiryDate;
    changedFields.push('expiryDate');
  }
  if (input.unit !== undefined) {
    doc.unit = input.unit;
    changedFields.push('unit');
  }
  if (input.stockQty !== undefined) {
    if (!Number.isInteger(input.stockQty) || input.stockQty < 0) {
      throw new BadRequestError('Stock quantity must be a non-negative integer');
    }
    doc.stockQty = input.stockQty;
    changedFields.push('stockQty');
  } else if (input.adjustStockDelta !== undefined) {
    if (!Number.isInteger(input.adjustStockDelta)) {
      throw new BadRequestError('Stock adjustment must be an integer');
    }
    const nextQty = doc.stockQty + input.adjustStockDelta;
    if (nextQty < 0) {
      throw new ConflictError(
        `Cannot reduce stock below 0 (current stock: ${doc.stockQty})`,
        { stockQty: doc.stockQty },
        'INSUFFICIENT_STOCK',
      );
    }
    doc.stockQty = nextQty;
    changedFields.push('stockQty');
  }
  if (input.reorderLevel !== undefined) {
    if (!Number.isInteger(input.reorderLevel) || input.reorderLevel < 0) {
      throw new BadRequestError('Reorder level must be a non-negative integer');
    }
    doc.reorderLevel = input.reorderLevel;
    changedFields.push('reorderLevel');
  }
  if (input.mrpPaise !== undefined) {
    assertIntegerPaise(input.mrpPaise, 'MRP');
    doc.mrpPaise = input.mrpPaise;
    changedFields.push('mrpPaise');
  }
  if (input.taxPct !== undefined) {
    doc.taxPct = input.taxPct;
    changedFields.push('taxPct');
  }
  if (input.isActive !== undefined) {
    doc.isActive = input.isActive;
    changedFields.push('isActive');
  }

  await doc.save();

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'medicine.update',
    entity: 'Medicine',
    entityId: doc.id,
    diff: { changedFields, stockQty: doc.stockQty },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  return serializeMedicine(doc);
}

export async function softDeleteMedicine(
  id: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<void> {
  const doc = await Medicine.findById(id);
  if (!doc) {
    throw new NotFoundError('Medicine not found');
  }

  doc.isActive = false;
  await markSoftDeleted(doc, actor.id);

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'medicine.soft_delete',
    entity: 'Medicine',
    entityId: doc.id,
    diff: { name: doc.name },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });
}

export interface DispensePrescriptionSuggestion {
  visitId: string;
  visitDate: string;
  doctorId: string;
  doctorName: string;
  lines: Array<
    PrescriptionLine & {
      matchedMedicine: SerializedMedicine | null;
    }
  >;
}

function matchMedicineForDrug(
  drug: string,
  catalog: SerializedMedicine[],
): SerializedMedicine | null {
  const needle = drug.trim().toLowerCase();
  if (!needle) return null;
  const primaryWord = needle.split(/\s+/)[0] ?? needle;

  const eligible = catalog.filter((m) => m.isActive && !m.isExpired);
  return (
    eligible.find((m) => m.name.toLowerCase() === needle) ??
    eligible.find((m) => m.name.toLowerCase().includes(needle)) ??
    eligible.find((m) => m.genericName && needle.includes(m.genericName.toLowerCase())) ??
    (primaryWord.length >= 4
      ? eligible.find(
          (m) =>
            m.name.toLowerCase().includes(primaryWord) ||
            m.genericName.toLowerCase().includes(primaryWord),
        )
      : undefined) ??
    null
  );
}

/**
 * Returns ONLY prescription drug names/doses/directions from recent visits for dispense matching.
 * Never returns clinical narrative notes or doctor-only privateNote (X1 compliant).
 */
export async function getPrescriptionsForDispense(
  patientId: string,
): Promise<DispensePrescriptionSuggestion[]> {
  const patient = await Patient.findById(patientId).select('_id');
  if (!patient) {
    throw new NotFoundError('Patient not found');
  }

  const [notes, activeCatalog] = await Promise.all([
    ClinicalNote.find({
      patientId: patient._id,
      'prescription.0': { $exists: true },
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .select('visitId doctorId prescription createdAt'),
    listMedicines({ activeOnly: true }),
  ]);

  if (notes.length === 0) return [];

  const visitIds = Array.from(new Set(notes.map((n) => String(n.visitId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const doctorIds = Array.from(new Set(notes.map((n) => String(n.doctorId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );

  const [visits, doctors] = await Promise.all([
    Visit.find({ _id: { $in: visitIds } })
      .setOptions({ includeDeleted: true })
      .select('date checkInAt'),
    User.find({ _id: { $in: doctorIds } })
      .setOptions({ includeDeleted: true })
      .select('name'),
  ]);

  const visitMap = new Map(visits.map((v) => [v.id, v]));
  const doctorMap = new Map(doctors.map((d) => [d.id, d.name]));

  return notes.map((note) => {
    const visit = visitMap.get(String(note.visitId));
    const doctorName = doctorMap.get(String(note.doctorId)) ?? 'Clinic Doctor';
    const visitDate = visit?.date ?? getISTDateKey(note.createdAt);

    return {
      visitId: String(note.visitId),
      visitDate,
      doctorId: String(note.doctorId),
      doctorName,
      lines: (note.prescription ?? []).map((line) => ({
        drug: line.drug,
        dose: line.dose,
        frequency: line.frequency,
        duration: line.duration,
        ...(line.instructions ? { instructions: line.instructions } : {}),
        matchedMedicine: matchMedicineForDrug(line.drug, activeCatalog),
      })),
    };
  });
}

export async function serializeDispenses(
  docs: MedicineDispenseDocument[],
): Promise<SerializedMedicineDispense[]> {
  if (docs.length === 0) return [];

  const patientIds = Array.from(new Set(docs.map((d) => String(d.patientId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const invoiceIds = Array.from(new Set(docs.map((d) => String(d.invoiceId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const userIds = Array.from(
    new Set(
      docs
        .flatMap((d) => [String(d.dispensedBy), d.doctorId ? String(d.doctorId) : ''])
        .filter(Boolean),
    ),
  ).map((id) => new mongoose.Types.ObjectId(id));

  const [patients, invoices, users] = await Promise.all([
    Patient.find({ _id: { $in: patientIds } })
      .setOptions({ includeDeleted: true })
      .select('uhid name mobile'),
    Invoice.find({ _id: { $in: invoiceIds } }).setOptions({ includeDeleted: true }),
    User.find({ _id: { $in: userIds } })
      .setOptions({ includeDeleted: true })
      .select('name'),
  ]);

  const serializedInvList = await serializeInvoices(invoices);
  const invMap = new Map(serializedInvList.map((inv) => [inv.id, inv]));
  const patientMap = new Map(patients.map((p) => [p.id, p]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  return docs.map((doc) => {
    const pid = String(doc.patientId);
    const invId = String(doc.invoiceId);
    const patient = patientMap.get(pid);
    const serializedInv = invMap.get(invId);
    const dispenser = userMap.get(String(doc.dispensedBy));
    const doctor = doc.doctorId ? userMap.get(String(doc.doctorId)) : undefined;

    return {
      id: doc.id,
      dispenseNo: doc.dispenseNo,
      financialYear: doc.financialYear,
      patientId: pid,
      visitId: doc.visitId ? String(doc.visitId) : null,
      doctorId: doc.doctorId ? String(doc.doctorId) : null,
      invoiceId: invId,
      invoiceRef: serializedInv?.invoiceRef ?? `INV-${invId.slice(-6).toUpperCase()}`,
      invoiceStatus: serializedInv?.status ?? 'draft',
      paymentStatus: serializedInv?.paymentStatus ?? 'DUE',
      items: doc.items.map((item) => ({
        medicineId: item.medicineId ? String(item.medicineId) : null,
        name: item.name,
        batchNo: item.batchNo ?? '',
        expiryDateIST: item.expiryDate ? getISTDateKey(item.expiryDate) : null,
        unit: item.unit ?? null,
        quantity: item.quantity,
        unitPricePaise: item.unitPricePaise,
        discountPaise: item.discountPaise,
        taxPct: item.taxPct,
        taxPaise: item.taxPaise,
        amountPaise: item.amountPaise,
      })),
      subtotalPaise: doc.subtotalPaise,
      discountPaise: doc.discountPaise,
      taxPaise: doc.taxPaise,
      totalPaise: doc.totalPaise,
      status: doc.status,
      notes: doc.notes ?? '',
      dispensedBy: {
        id: String(doc.dispensedBy),
        name: dispenser?.name ?? 'Clinic Staff',
      },
      patient: {
        id: pid,
        uhid: patient?.uhid ?? '',
        name: patient?.name ?? 'Unknown Patient',
        mobile: patient?.mobile ?? '',
      },
      doctor: doctor ? { id: doctor.id, name: doctor.name } : null,
      dispensedAt: doc.dispensedAt.toISOString(),
      dispensedDateIST: doc.dispensedDateIST,
      cancelledAt: doc.cancelledAt ? doc.cancelledAt.toISOString() : null,
      cancelReason: doc.cancelReason ?? '',
      createdAt: doc.createdAt.toISOString(),
    };
  });
}

export async function listDispenses(query: {
  patientId?: string;
  dateIST?: string;
  status?: DispenseStatus;
  page: number;
  limit: number;
}) {
  const filter: Record<string, unknown> = {};
  if (query.patientId) filter.patientId = new mongoose.Types.ObjectId(query.patientId);
  if (query.dateIST) filter.dispensedDateIST = query.dateIST;
  if (query.status) filter.status = query.status;

  const skip = (query.page - 1) * query.limit;
  const [docs, total] = await Promise.all([
    MedicineDispense.find(filter)
      .sort({ dispensedAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(query.limit),
    MedicineDispense.countDocuments(filter),
  ]);

  return {
    dispenses: await serializeDispenses(docs),
    total,
    page: query.page,
    limit: query.limit,
  };
}

export async function getDispenseSummary(dateIST?: string) {
  const todayIST = dateIST ?? getISTDateKey(new Date());
  const [todayDispenses, allMeds] = await Promise.all([
    MedicineDispense.find({ dispensedDateIST: todayIST, status: 'dispensed' }).select('totalPaise'),
    listMedicines({ activeOnly: true }),
  ]);

  const todaySalesPaise = todayDispenses.reduce((sum, d) => sum + d.totalPaise, 0);
  const lowStockCount = allMeds.filter((m) => m.isLowStock).length;
  const expiredCount = allMeds.filter((m) => m.isExpired).length;
  const expiringSoonCount = allMeds.filter((m) => m.isExpiringSoon).length;

  return {
    dateIST: todayIST,
    todayDispenseCount: todayDispenses.length,
    todaySalesPaise,
    activeMedicineCount: allMeds.length,
    lowStockCount,
    expiredCount,
    expiringSoonCount,
  };
}

export interface CreateDispenseItemInput {
  medicineId?: string;
  name?: string;
  quantity: number;
  ratePaise?: number;
  discountPaise?: number;
  taxPct?: number;
}

export async function createMedicineDispense(
  input: {
    patientId: string;
    visitId?: string;
    doctorId?: string;
    items: CreateDispenseItemInput[];
    invoiceDiscountPaise?: number;
    notes?: string;
    finalizeInvoice?: boolean;
    payment?: {
      amountPaise: number;
      mode: PaymentMode;
      reference?: string;
      note?: string;
    };
  },
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
  originOverride?: string,
): Promise<{
  dispense: SerializedMedicineDispense;
  invoice: SerializedInvoice;
  payment: SerializedPayment | null;
  verificationPath: string | null;
  qrDataUrl: string | null;
}> {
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

  if (resolvedDoctorId) {
    const docUser = await User.findById(resolvedDoctorId).select('_id roles');
    if (!docUser || !docUser.roles.includes('doctor')) {
      throw new NotFoundError('Doctor not found');
    }
  }

  if (input.payment) {
    assertIntegerPaise(input.payment.amountPaise, 'Payment amount');
    if (input.payment.amountPaise <= 0) {
      throw new BadRequestError('Payment amount must be greater than zero');
    }
  }

  const now = new Date();
  const todayIST = getISTDateKey(now);
  const fy = getFinancialYear(now);
  const shouldFinalize = input.finalizeInvoice ?? true;
  if (!shouldFinalize && input.payment) {
    throw new BadRequestError(
      'Cannot record a payment on a draft dispense invoice; finalize the invoice first',
    );
  }

  const dispenseCounterKey = `medicine_dispense:${fy}`;
  const invoiceCounterKey = `invoice:${fy}`;
  const receiptCounterKey = `receipt:${fy}`;

  await ensureDefaultClinicSettings();
  await Promise.all([
    ensureCounterDoc(dispenseCounterKey),
    ...(shouldFinalize ? [ensureCounterDoc(invoiceCounterKey)] : []),
    ...(input.payment ? [ensureCounterDoc(receiptCounterKey)] : []),
  ]);

  const txResult = await withTransaction(async (session) => {
    const resolvedItems: Array<{
      itemInput: InvoiceItemInput;
      medicineDoc: MedicineDocument | null;
    }> = [];

    for (const rawItem of input.items) {
      if (!rawItem.medicineId) {
        const customName = rawItem.name?.trim();
        if (!customName) {
          throw new BadRequestError('Medicine name or catalog item is required');
        }
        if (rawItem.ratePaise === undefined) {
          throw new BadRequestError(`Unit price is required for "${customName}"`);
        }
        resolvedItems.push({
          itemInput: {
            description: customName,
            quantity: rawItem.quantity,
            ratePaise: rawItem.ratePaise,
            discountPaise: rawItem.discountPaise ?? 0,
            taxPct: rawItem.taxPct ?? 0,
          },
          medicineDoc: null,
        });
        continue;
      }

      const existingMed = await Medicine.findById(rawItem.medicineId, null, { session });
      if (!existingMed) {
        throw new NotFoundError(`Medicine not found: ${rawItem.medicineId}`);
      }
      if (!existingMed.isActive) {
        throw new ConflictError(
          `${existingMed.name} is inactive and cannot be dispensed`,
          { medicineId: existingMed.id },
          'MEDICINE_INACTIVE',
        );
      }
      if (existingMed.expiryDate && getISTDateKey(existingMed.expiryDate) < todayIST) {
        throw new ConflictError(
          `${existingMed.name} (batch ${existingMed.batchNo || 'N/A'}) is expired and cannot be dispensed`,
          { medicineId: existingMed.id },
          'MEDICINE_EXPIRED',
        );
      }

      const decremented = await Medicine.findOneAndUpdate(
        {
          _id: existingMed._id,
          isActive: true,
          stockQty: { $gte: rawItem.quantity },
        },
        { $inc: { stockQty: -rawItem.quantity } },
        { returnDocument: 'after', session },
      );

      if (!decremented) {
        throw new ConflictError(
          `Insufficient stock for ${existingMed.name} (available: ${existingMed.stockQty}, requested: ${rawItem.quantity})`,
          {
            medicineId: existingMed.id,
            availableQty: existingMed.stockQty,
            requestedQty: rawItem.quantity,
          },
          'INSUFFICIENT_STOCK',
        );
      }

      const labelParts = [decremented.name];
      if (decremented.batchNo) {
        labelParts.push(`[Batch ${decremented.batchNo}]`);
      }

      resolvedItems.push({
        itemInput: {
          medicineId: decremented.id,
          description: labelParts.join(' '),
          quantity: rawItem.quantity,
          ratePaise: rawItem.ratePaise ?? decremented.mrpPaise,
          discountPaise: rawItem.discountPaise ?? 0,
          taxPct: rawItem.taxPct ?? decremented.taxPct,
        },
        medicineDoc: decremented,
      });
    }

    const invoiceDiscountPaise = input.invoiceDiscountPaise ?? 0;
    const computed = computeInvoiceTotals(
      resolvedItems.map((r) => r.itemInput),
      invoiceDiscountPaise,
    );

    if (input.payment && input.payment.amountPaise > computed.totalPaise) {
      throw new ConflictError(
        `Payment amount (${formatINR(input.payment.amountPaise)}) exceeds dispense bill total (${formatINR(computed.totalPaise)})`,
        { balancePaise: computed.totalPaise, attemptedPaise: input.payment.amountPaise },
        'OVERPAYMENT_REJECTED',
      );
    }

    const settings = await ClinicSettings.findOne({ singletonKey: 'default' }, null, { session });
    const dispenseSeq = await nextSequence(dispenseCounterKey, session);
    const dispenseNo = `DISP/${fy}/${String(dispenseSeq).padStart(4, '0')}`;

    const invoiceId = new mongoose.Types.ObjectId();
    const dispenseId = new mongoose.Types.ObjectId();
    const doctorObjId = resolvedDoctorId
      ? new mongoose.Types.ObjectId(resolvedDoctorId)
      : undefined;
    const visitObjId = input.visitId ? new mongoose.Types.ObjectId(input.visitId) : undefined;

    let invoiceNo: string | undefined;
    let verificationToken: string | undefined;
    if (shouldFinalize) {
      const prefix = settings?.invoicePrefix || 'INV';
      const invSeq = await nextSequence(invoiceCounterKey, session);
      invoiceNo = `${prefix}/${fy}/${String(invSeq).padStart(4, '0')}`;
      verificationToken = crypto.randomBytes(24).toString('base64url');
    }

    const invoiceDraftModel = new Invoice({
      _id: invoiceId,
      kind: 'invoice',
      invoiceNo,
      financialYear: fy,
      patientId: patient._id,
      visitId: visitObjId,
      dispenseId,
      doctorId: doctorObjId,
      items: computed.items.map((item) => ({
        ...(item.medicineId ? { medicineId: new mongoose.Types.ObjectId(item.medicineId) } : {}),
        description: item.description,
        quantity: item.quantity,
        ratePaise: item.ratePaise,
        discountPaise: item.discountPaise,
        taxPct: item.taxPct,
        taxPaise: item.taxPaise,
        amountPaise: item.amountPaise,
      })),
      subtotalPaise: computed.subtotalPaise,
      invoiceDiscountPaise,
      discountPaise: computed.discountPaise,
      taxPaise: computed.taxPaise,
      totalPaise: computed.totalPaise,
      notes: input.notes?.trim()
        ? `Pharmacy Dispense (${dispenseNo}): ${input.notes.trim()}`
        : `Pharmacy Dispense (${dispenseNo})`,
      status: shouldFinalize ? 'finalized' : 'draft',
      ...(shouldFinalize
        ? {
            finalizedAt: now,
            finalizedBy: new mongoose.Types.ObjectId(actor.id),
            verificationToken,
          }
        : {}),
      createdBy: new mongoose.Types.ObjectId(actor.id),
    });

    if (shouldFinalize) {
      invoiceDraftModel.snapshot = await buildFrozenSnapshot(invoiceDraftModel, session);
    }

    await invoiceDraftModel.save({ session });

    const [dispenseDoc] = await MedicineDispense.create(
      [
        {
          _id: dispenseId,
          dispenseNo,
          financialYear: fy,
          patientId: patient._id,
          visitId: visitObjId,
          doctorId: doctorObjId,
          invoiceId: invoiceDraftModel._id,
          items: computed.items.map((item, idx) => {
            const medDoc = resolvedItems[idx]?.medicineDoc;
            return {
              ...(medDoc ? { medicineId: medDoc._id } : {}),
              name: medDoc ? medDoc.name : item.description,
              ...(medDoc?.batchNo ? { batchNo: medDoc.batchNo } : {}),
              ...(medDoc?.expiryDate ? { expiryDate: medDoc.expiryDate } : {}),
              ...(medDoc?.unit ? { unit: medDoc.unit } : {}),
              quantity: item.quantity,
              unitPricePaise: item.ratePaise,
              discountPaise: item.discountPaise,
              taxPct: item.taxPct,
              taxPaise: item.taxPaise,
              amountPaise: item.amountPaise,
            };
          }),
          subtotalPaise: computed.subtotalPaise,
          discountPaise: computed.discountPaise,
          taxPaise: computed.taxPaise,
          totalPaise: computed.totalPaise,
          status: 'dispensed',
          notes: input.notes?.trim() || undefined,
          dispensedBy: new mongoose.Types.ObjectId(actor.id),
          dispensedAt: now,
          dispensedDateIST: todayIST,
        },
      ],
      { session },
    );

    let createdPayment = null;
    if (input.payment) {
      const prefix = settings?.receiptPrefix || 'REC';
      const recSeq = await nextSequence(receiptCounterKey, session);
      const receiptNo = `${prefix}/${fy}/${String(recSeq).padStart(4, '0')}`;
      const payDocs = await Payment.create(
        [
          {
            receiptNo,
            financialYear: fy,
            invoiceId: invoiceDraftModel._id,
            patientId: patient._id,
            amountPaise: input.payment.amountPaise,
            mode: input.payment.mode,
            reference: input.payment.reference?.trim() || undefined,
            note: input.payment.note?.trim() || `Pharmacy dispense ${dispenseNo}`,
            receivedBy: new mongoose.Types.ObjectId(actor.id),
            paidAt: now,
            paidDateIST: todayIST,
            reversalRequestStatus: 'none',
          },
        ],
        { session },
      );
      createdPayment = payDocs[0]!;
    }

    return {
      dispenseDoc: dispenseDoc!,
      invoiceDoc: invoiceDraftModel as InvoiceDocument,
      paymentDoc: createdPayment,
    };
  });

  if (txResult.paymentDoc) {
    await generateAndAttachReceiptPdf(txResult.paymentDoc);
  }

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'dispense.create',
    entity: 'MedicineDispense',
    entityId: txResult.dispenseDoc.id,
    diff: {
      dispenseNo: txResult.dispenseDoc.dispenseNo,
      invoiceId: txResult.invoiceDoc.id,
      invoiceNo: txResult.invoiceDoc.invoiceNo,
      totalPaise: txResult.dispenseDoc.totalPaise,
      itemCount: txResult.dispenseDoc.items.length,
      paidPaise: txResult.paymentDoc?.amountPaise ?? 0,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [[serializedDispense], [serializedInvoice], serializedPaymentList, qrAssets] =
    await Promise.all([
      serializeDispenses([txResult.dispenseDoc]),
      serializeInvoices([txResult.invoiceDoc]),
      txResult.paymentDoc ? serializePayments([txResult.paymentDoc]) : Promise.resolve([]),
      generateQrAssets(txResult.invoiceDoc.verificationToken, originOverride),
    ]);

  return {
    dispense: serializedDispense!,
    invoice: serializedInvoice!,
    payment: serializedPaymentList[0] ?? null,
    verificationPath: txResult.invoiceDoc.verificationToken
      ? `/verify/${txResult.invoiceDoc.verificationToken}`
      : null,
    qrDataUrl: qrAssets.qrDataUri ?? null,
  };
}

export async function cancelMedicineDispense(
  dispenseId: string,
  reason: string,
  actor: AuthPrincipal,
  auditMeta: { ip: string; userAgent?: string },
): Promise<SerializedMedicineDispense> {
  const trimmedReason = reason.trim();
  if (trimmedReason.length < 3) {
    throw new BadRequestError('Cancellation reason must be at least 3 characters');
  }

  const now = new Date();
  const updatedDoc = await withTransaction(async (session) => {
    const dispense = await MedicineDispense.findById(dispenseId, null, { session });
    if (!dispense) {
      throw new NotFoundError('Medicine dispense record not found');
    }
    if (dispense.status === 'cancelled') {
      throw new ConflictError(
        'This dispense record is already cancelled',
        undefined,
        'DISPENSE_CANCELLED',
      );
    }

    const invoice = await Invoice.findById(dispense.invoiceId, null, { session }).setOptions({
      includeDeleted: true,
    });
    if (invoice && !invoice.isDeleted) {
      if (invoice.status === 'finalized') {
        const creditNote = await Invoice.findOne(
          { kind: 'credit_note', creditNoteForInvoiceId: invoice._id },
          { _id: 1 },
          { session },
        );
        if (!creditNote) {
          throw new ConflictError(
            'Issue a credit note on the finalized invoice before cancelling dispense and restocking',
            { invoiceId: invoice.id },
            'INVOICE_LOCKED',
          );
        }
      } else if (invoice.status === 'draft') {
        const netPaymentAgg = await Payment.aggregate<{ netPaise: number }>([
          { $match: { invoiceId: invoice._id, isDeleted: { $ne: true } } },
          { $group: { _id: null, netPaise: { $sum: '$amountPaise' } } },
        ]).session(session);
        const netPaid = netPaymentAgg[0]?.netPaise ?? 0;
        if (netPaid > 0) {
          throw new ConflictError(
            'Reverse payments on the linked invoice before cancelling dispense',
            { invoiceId: invoice.id, netPaid },
            'INVOICE_HAS_PAYMENTS',
          );
        }
        invoice.status = 'cancelled';
        await invoice.save({ session });
      }
    }

    for (const item of dispense.items) {
      if (item.medicineId) {
        await Medicine.updateOne(
          { _id: item.medicineId },
          { $inc: { stockQty: item.quantity } },
          { session },
        ).setOptions({ includeDeleted: true });
      }
    }

    dispense.status = 'cancelled';
    dispense.cancelledAt = now;
    dispense.cancelledBy = new mongoose.Types.ObjectId(actor.id);
    dispense.cancelReason = trimmedReason;
    await dispense.save({ session });

    return dispense;
  });

  await recordAudit({
    actorId: actor.id,
    actorRoles: actor.roles,
    action: 'dispense.cancel',
    entity: 'MedicineDispense',
    entityId: updatedDoc.id,
    diff: {
      dispenseNo: updatedDoc.dispenseNo,
      reason: trimmedReason,
    },
    ip: auditMeta.ip,
    userAgent: auditMeta.userAgent,
  });

  const [serialized] = await serializeDispenses([updatedDoc]);
  return serialized!;
}

export async function ensureDefaultMedicines(): Promise<number> {
  const count = await Medicine.countDocuments({});
  if (count > 0) return 0;

  const today = new Date();
  const futureMonths = (m: number) =>
    new Date(`${addISTMonths(getISTDateKey(today), m)}T12:00:00+05:30`);

  const defaults: Array<{
    name: string;
    genericName: string;
    batchNo: string;
    expiryDate: Date;
    unit: MedicineUnit;
    stockQty: number;
    reorderLevel: number;
    mrpPaise: number;
    taxPct: number;
  }> = [
    {
      name: 'Paracetamol 650mg Tablet',
      genericName: 'Paracetamol',
      batchNo: 'PCM-26A',
      expiryDate: futureMonths(14),
      unit: 'tablet',
      stockQty: 120,
      reorderLevel: 20,
      mrpPaise: 250,
      taxPct: 5,
    },
    {
      name: 'Azithromycin 500mg Tablet',
      genericName: 'Azithromycin',
      batchNo: 'AZI-26B',
      expiryDate: futureMonths(12),
      unit: 'tablet',
      stockQty: 45,
      reorderLevel: 10,
      mrpPaise: 2400,
      taxPct: 12,
    },
    {
      name: 'Amoxicillin + Clavulanate 625mg',
      genericName: 'Co-Amoxiclav',
      batchNo: 'AMC-26C',
      expiryDate: futureMonths(11),
      unit: 'tablet',
      stockQty: 60,
      reorderLevel: 15,
      mrpPaise: 3200,
      taxPct: 12,
    },
    {
      name: 'Cetirizine 10mg Tablet',
      genericName: 'Cetirizine',
      batchNo: 'CET-26D',
      expiryDate: futureMonths(18),
      unit: 'tablet',
      stockQty: 95,
      reorderLevel: 15,
      mrpPaise: 400,
      taxPct: 5,
    },
    {
      name: 'Pantoprazole 40mg Tablet',
      genericName: 'Pantoprazole',
      batchNo: 'PAN-26E',
      expiryDate: futureMonths(16),
      unit: 'tablet',
      stockQty: 80,
      reorderLevel: 15,
      mrpPaise: 950,
      taxPct: 12,
    },
    {
      name: 'ORS Oral Rehydration Sachet',
      genericName: 'Electrolytes',
      batchNo: 'ORS-26F',
      expiryDate: futureMonths(10),
      unit: 'sachet',
      stockQty: 50,
      reorderLevel: 10,
      mrpPaise: 2100,
      taxPct: 5,
    },
    {
      name: 'Salbutamol Inhaler 100mcg',
      genericName: 'Salbutamol',
      batchNo: 'SAL-26G',
      expiryDate: futureMonths(9),
      unit: 'inhaler',
      stockQty: 12,
      reorderLevel: 5,
      mrpPaise: 16500,
      taxPct: 12,
    },
    {
      name: 'Mupirocin 2% Skin Ointment (15g)',
      genericName: 'Mupirocin',
      batchNo: 'MUP-26H',
      expiryDate: futureMonths(8),
      unit: 'tube',
      stockQty: 8,
      reorderLevel: 10,
      mrpPaise: 14500,
      taxPct: 12,
    },
  ];

  await Medicine.insertMany(defaults.map((item) => ({ ...item, isActive: true })));
  return defaults.length;
}
