import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export const INSTALLMENT_FREQUENCIES = ['weekly', 'monthly', 'custom'] as const;
export type InstallmentFrequency = (typeof INSTALLMENT_FREQUENCIES)[number];

export const INSTALLMENT_ITEM_STATUSES = ['Pending', 'Partial', 'Paid', 'Overdue'] as const;
export type InstallmentItemStatus = (typeof INSTALLMENT_ITEM_STATUSES)[number];

export interface InstallmentScheduleItem {
  _id: Types.ObjectId;
  sequence: number;
  dueDate: Date;
  dueDateIST: string;
  amountPaise: number;
  paidPaise: number;
  status: InstallmentItemStatus;
}

export interface InstallmentPlanDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  invoiceId: Types.ObjectId;
  patientId: Types.ObjectId;
  totalPaise: number;
  downPaymentPaise: number;
  frequency: InstallmentFrequency;
  schedule: InstallmentScheduleItem[];
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const installmentScheduleItemSchema = new Schema<InstallmentScheduleItem>(
  {
    sequence: { type: Number, required: true, min: 1 },
    dueDate: { type: Date, required: true },
    dueDateIST: {
      type: String,
      required: true,
      match: [/^\d{4}-\d{2}-\d{2}$/, 'dueDateIST must be YYYY-MM-DD in IST'],
    },
    amountPaise: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value >= 1,
        message: 'Installment amount must be a positive integer in paise',
      },
    },
    paidPaise: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value >= 0,
        message: 'Paid amount must be a non-negative integer in paise',
      },
    },
    status: {
      type: String,
      enum: INSTALLMENT_ITEM_STATUSES,
      required: true,
      default: 'Pending',
    },
  },
  { _id: true },
);

const installmentPlanSchema = new Schema<InstallmentPlanDocument>(
  {
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', required: true },
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    totalPaise: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value > 0,
        message: 'Total must be a positive integer in paise',
      },
    },
    downPaymentPaise: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value >= 0,
        message: 'Down payment must be a non-negative integer in paise',
      },
    },
    frequency: { type: String, enum: INSTALLMENT_FREQUENCIES, required: true },
    schedule: {
      type: [installmentScheduleItemSchema],
      required: true,
      validate: {
        validator: (items: InstallmentScheduleItem[]) => Array.isArray(items) && items.length > 0,
        message: 'Installment schedule must have at least one entry',
      },
    },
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

installmentPlanSchema.index(
  { invoiceId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
installmentPlanSchema.index({ patientId: 1, createdAt: -1 });
installmentPlanSchema.index({ 'schedule.dueDateIST': 1 });

installmentPlanSchema.plugin(softDeletePlugin);

export const InstallmentPlan = mongoose.model<InstallmentPlanDocument>(
  'InstallmentPlan',
  installmentPlanSchema,
);
