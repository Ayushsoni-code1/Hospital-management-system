import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export const INVOICE_STATUSES = ['draft', 'finalized', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export interface InvoiceItem {
  serviceId?: Types.ObjectId;
  description: string;
  quantity: number;
  ratePaise: number;
  discountPaise: number;
  taxPct: number;
  taxPaise: number;
  amountPaise: number;
}

export interface InvoiceDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  invoiceNo?: string;
  financialYear: string;
  patientId: Types.ObjectId;
  visitId?: Types.ObjectId;
  planId?: Types.ObjectId;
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
  verificationToken?: string;
  pdfKey?: string;
  creditNoteForInvoiceId?: Types.ObjectId;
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

const invoiceSchema = new Schema<InvoiceDocument>(
  {
    invoiceNo: { type: String, trim: true, maxlength: 40 },
    financialYear: { type: String, required: true, trim: true, maxlength: 16 },
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    visitId: { type: Schema.Types.ObjectId, ref: 'Visit' },
    planId: { type: Schema.Types.ObjectId, ref: 'TreatmentPlan' },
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
    verificationToken: { type: String, trim: true },
    pdfKey: { type: String, trim: true },
    creditNoteForInvoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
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

invoiceSchema.index(
  { invoiceNo: 1 },
  { unique: true, partialFilterExpression: { invoiceNo: { $type: 'string' } } },
);
invoiceSchema.index({ patientId: 1, createdAt: -1 });
invoiceSchema.index({ visitId: 1 });
invoiceSchema.index({ status: 1, createdAt: -1 });

invoiceSchema.plugin(softDeletePlugin);

export const Invoice = mongoose.model<InvoiceDocument>('Invoice', invoiceSchema);
