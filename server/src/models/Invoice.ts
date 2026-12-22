import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { ConflictError } from '../utils/errors.js';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export const INVOICE_STATUSES = ['draft', 'finalized', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_KINDS = ['invoice', 'credit_note'] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];

export interface InvoiceItem {
  serviceId?: Types.ObjectId;
  medicineId?: Types.ObjectId;
  description: string;
  quantity: number;
  ratePaise: number;
  discountPaise: number;
  taxPct: number;
  taxPaise: number;
  amountPaise: number;
}

export interface InvoiceFrozenSnapshot {
  clinic: {
    name: string;
    address: string;
    phone: string;
    registrationNo: string;
    gstin?: string;
    logoKey?: string;
    stampKey?: string;
  };
  doctor?: {
    id: Types.ObjectId;
    name: string;
    speciality?: string;
    registrationNo?: string;
    signatureKey?: string;
    allowSignatureOnBills: boolean;
  };
  patient: {
    name: string;
    uhid: string;
    ageYears?: number;
    gender: string;
    mobile: string;
  };
}

export interface InvoiceDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  kind: InvoiceKind;
  invoiceNo?: string;
  financialYear: string;
  patientId: Types.ObjectId;
  visitId?: Types.ObjectId;
  planId?: Types.ObjectId;
  dispenseId?: Types.ObjectId;
  doctorId?: Types.ObjectId;
  items: InvoiceItem[];
  subtotalPaise: number;
  invoiceDiscountPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  notes?: string;
  status: InvoiceStatus;
  finalizedAt?: Date;
  finalizedBy?: Types.ObjectId;
  verificationToken?: string;
  pdfKey?: string;
  pdfPrintCount: number;
  lastPrintedAt?: Date;
  snapshot?: InvoiceFrozenSnapshot;
  creditNoteForInvoiceId?: Types.ObjectId;
  creditNoteReason?: string;
  replacesInvoiceId?: Types.ObjectId;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const integerPaiseValidator = {
  validator: (value: number) => Number.isInteger(value) && value >= 0,
  message: 'Money value must be a non-negative integer in paise',
};

const invoiceItemSchema = new Schema<InvoiceItem>(
  {
    serviceId: { type: Schema.Types.ObjectId, ref: 'Service' },
    medicineId: { type: Schema.Types.ObjectId, ref: 'Medicine' },
    description: { type: String, required: true, trim: true, maxlength: 240 },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value >= 1,
        message: 'Quantity must be a positive integer',
      },
    },
    ratePaise: { type: Number, required: true, min: 0, validate: integerPaiseValidator },
    discountPaise: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: integerPaiseValidator,
    },
    taxPct: { type: Number, required: true, default: 0, min: 0, max: 100 },
    taxPaise: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: integerPaiseValidator,
    },
    amountPaise: { type: Number, required: true, min: 0, validate: integerPaiseValidator },
  },
  { _id: false },
);

const invoiceSnapshotSchema = new Schema<InvoiceFrozenSnapshot>(
  {
    clinic: {
      name: { type: String, required: true, trim: true },
      address: { type: String, default: '', trim: true },
      phone: { type: String, default: '', trim: true },
      registrationNo: { type: String, default: '', trim: true },
      gstin: { type: String, trim: true },
      logoKey: { type: String, trim: true },
      stampKey: { type: String, trim: true },
    },
    doctor: {
      type: new Schema(
        {
          id: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          name: { type: String, required: true, trim: true },
          speciality: { type: String, trim: true },
          registrationNo: { type: String, trim: true },
          signatureKey: { type: String, trim: true },
          allowSignatureOnBills: { type: Boolean, default: false },
        },
        { _id: false },
      ),
      default: undefined,
    },
    patient: {
      name: { type: String, required: true, trim: true },
      uhid: { type: String, required: true, trim: true },
      ageYears: { type: Number },
      gender: { type: String, required: true, trim: true },
      mobile: { type: String, required: true, trim: true },
    },
  },
  { _id: false },
);

const invoiceSchema = new Schema<InvoiceDocument>(
  {
    kind: { type: String, enum: INVOICE_KINDS, required: true, default: 'invoice' },
    invoiceNo: { type: String, trim: true, maxlength: 40 },
    financialYear: { type: String, required: true, trim: true, maxlength: 16 },
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    visitId: { type: Schema.Types.ObjectId, ref: 'Visit' },
    planId: { type: Schema.Types.ObjectId, ref: 'TreatmentPlan' },
    dispenseId: { type: Schema.Types.ObjectId, ref: 'MedicineDispense' },
    doctorId: { type: Schema.Types.ObjectId, ref: 'User' },
    items: {
      type: [invoiceItemSchema],
      required: true,
      validate: {
        validator: (items: InvoiceItem[]) => Array.isArray(items) && items.length > 0,
        message: 'Invoice must contain at least one item',
      },
    },
    subtotalPaise: { type: Number, required: true, min: 0, validate: integerPaiseValidator },
    invoiceDiscountPaise: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: integerPaiseValidator,
    },
    discountPaise: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: integerPaiseValidator,
    },
    taxPaise: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: integerPaiseValidator,
    },
    totalPaise: { type: Number, required: true, min: 0, validate: integerPaiseValidator },
    notes: { type: String, trim: true, maxlength: 500 },
    status: { type: String, enum: INVOICE_STATUSES, required: true, default: 'draft' },
    finalizedAt: { type: Date },
    finalizedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verificationToken: { type: String, trim: true },
    pdfKey: { type: String, trim: true },
    pdfPrintCount: { type: Number, required: true, default: 0, min: 0 },
    lastPrintedAt: { type: Date },
    snapshot: { type: invoiceSnapshotSchema, default: undefined },
    creditNoteForInvoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
    creditNoteReason: { type: String, trim: true, maxlength: 500 },
    replacesInvoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret.__v;
        return ret;
      },
    },
  },
);

invoiceSchema.post('init', function () {
  this.$locals.wasFinalized = this.status === 'finalized';
});

const ALLOWED_FINALIZED_PRINT_PATHS = new Set([
  'pdfKey',
  'pdfPrintCount',
  'lastPrintedAt',
  'updatedAt',
]);

invoiceSchema.pre('save', function () {
  if (!this.isNew && this.$locals.wasFinalized) {
    const disallowed = this.modifiedPaths().filter((p) => !ALLOWED_FINALIZED_PRINT_PATHS.has(p));
    if (disallowed.length > 0) {
      throw new ConflictError(
        'Finalized invoices are immutable and cannot be modified; issue a credit note instead',
        { disallowed },
        'INVOICE_LOCKED',
      );
    }
  }
});

const guardFinalizedQueryUpdate = function (this: mongoose.Query<unknown, InvoiceDocument>) {
  const opts = this.getOptions() as { allowFinalizedPrintMeta?: boolean };
  if (opts?.allowFinalizedPrintMeta) {
    return;
  }
  const update = this.getUpdate() as Record<string, unknown> | null;
  if (!update) return;
  const setObj = (update.$set as Record<string, unknown> | undefined) ?? {};
  const incObj = (update.$inc as Record<string, unknown> | undefined) ?? {};
  const touchedKeys = [
    ...Object.keys(update).filter((k) => !k.startsWith('$')),
    ...Object.keys(setObj),
    ...Object.keys(incObj),
  ];
  const onlyPrintMeta =
    touchedKeys.length > 0 &&
    touchedKeys.every((k) => ALLOWED_FINALIZED_PRINT_PATHS.has(k)) &&
    !('$unset' in update) &&
    !('$push' in update);
  if (!onlyPrintMeta) {
    this.where({ status: { $ne: 'finalized' } });
  }
};

invoiceSchema.pre('updateOne', guardFinalizedQueryUpdate);
invoiceSchema.pre('findOneAndUpdate', guardFinalizedQueryUpdate);
invoiceSchema.pre('updateMany', guardFinalizedQueryUpdate);

invoiceSchema.index(
  { invoiceNo: 1 },
  { unique: true, partialFilterExpression: { invoiceNo: { $type: 'string' } } },
);
invoiceSchema.index(
  { verificationToken: 1 },
  { unique: true, partialFilterExpression: { verificationToken: { $type: 'string' } } },
);
invoiceSchema.index(
  { creditNoteForInvoiceId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      creditNoteForInvoiceId: { $type: 'objectId' },
      isDeleted: false,
    },
  },
);
invoiceSchema.index({ patientId: 1, createdAt: -1 });
invoiceSchema.index({ visitId: 1 });
invoiceSchema.index({ status: 1, createdAt: -1 });

invoiceSchema.plugin(softDeletePlugin);

export const Invoice = mongoose.model<InvoiceDocument>('Invoice', invoiceSchema);
