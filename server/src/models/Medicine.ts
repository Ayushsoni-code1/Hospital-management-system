import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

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

export interface MedicineDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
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
  createdAt: Date;
  updatedAt: Date;
}

const integerValidator = (label: string) => ({
  validator: (value: number) => Number.isInteger(value) && value >= 0,
  message: `${label} must be a non-negative integer`,
});

const medicineSchema = new Schema<MedicineDocument>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    genericName: {
      type: String,
      trim: true,
      maxlength: 160,
    },
    batchNo: {
      type: String,
      trim: true,
      maxlength: 60,
    },
    expiryDate: {
      type: Date,
    },
    unit: {
      type: String,
      enum: MEDICINE_UNITS,
      required: true,
      default: 'tablet',
    },
    stockQty: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: integerValidator('Stock quantity'),
    },
    reorderLevel: {
      type: Number,
      required: true,
      default: 10,
      min: 0,
      validate: integerValidator('Reorder level'),
    },
    mrpPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: integerValidator('MRP (paise)'),
    },
    taxPct: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: 100,
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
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

medicineSchema.plugin(softDeletePlugin);

medicineSchema.index({ isActive: 1, name: 1 });
medicineSchema.index({ name: 'text', genericName: 'text', batchNo: 'text' });

export const Medicine = mongoose.model<MedicineDocument>('Medicine', medicineSchema);
