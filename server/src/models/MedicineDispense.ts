import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { MEDICINE_UNITS, type MedicineUnit } from './Medicine.js';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export const DISPENSE_STATUSES = ['dispensed', 'cancelled'] as const;
export type DispenseStatus = (typeof DISPENSE_STATUSES)[number];

export interface MedicineDispenseItem {
  medicineId?: Types.ObjectId;
  name: string;
  batchNo?: string;
  expiryDate?: Date;
  unit?: MedicineUnit;
  quantity: number;
  unitPricePaise: number;
  discountPaise: number;
  taxPct: number;
  taxPaise: number;
  amountPaise: number;
}

export interface MedicineDispenseDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  dispenseNo: string;
  financialYear: string;
  patientId: Types.ObjectId;
  visitId?: Types.ObjectId;
  doctorId?: Types.ObjectId;
  invoiceId: Types.ObjectId;
  items: MedicineDispenseItem[];
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  status: DispenseStatus;
  notes?: string;
  dispensedBy: Types.ObjectId;
  dispensedAt: Date;
  dispensedDateIST: string;
  cancelledAt?: Date;
  cancelledBy?: Types.ObjectId;
  cancelReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const integerPaiseValidator = {
  validator: (value: number) => Number.isInteger(value) && value >= 0,
  message: 'Money value must be a non-negative integer in paise',
};

const dispenseItemSchema = new Schema<MedicineDispenseItem>(
  {
    medicineId: { type: Schema.Types.ObjectId, ref: 'Medicine' },
    name: { type: String, required: true, trim: true, maxlength: 240 },
    batchNo: { type: String, trim: true, maxlength: 60 },
    expiryDate: { type: Date },
    unit: { type: String, enum: MEDICINE_UNITS },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value >= 1,
        message: 'Quantity must be a positive integer',
      },
    },
    unitPricePaise: { type: Number, required: true, min: 0, validate: integerPaiseValidator },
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

const medicineDispenseSchema = new Schema<MedicineDispenseDocument>(
  {
    dispenseNo: { type: String, required: true, trim: true, maxlength: 40 },
    financialYear: { type: String, required: true, trim: true, maxlength: 16 },
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    visitId: { type: Schema.Types.ObjectId, ref: 'Visit' },
    doctorId: { type: Schema.Types.ObjectId, ref: 'User' },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', required: true },
    items: {
      type: [dispenseItemSchema],
      required: true,
      validate: {
        validator: (items: MedicineDispenseItem[]) => Array.isArray(items) && items.length > 0,
        message: 'Dispense record must contain at least one medicine',
      },
    },
    subtotalPaise: { type: Number, required: true, min: 0, validate: integerPaiseValidator },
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
    status: { type: String, enum: DISPENSE_STATUSES, required: true, default: 'dispensed' },
    notes: { type: String, trim: true, maxlength: 500 },
    dispensedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    dispensedAt: { type: Date, required: true, default: Date.now },
    dispensedDateIST: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    cancelledAt: { type: Date },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
    cancelReason: { type: String, trim: true, maxlength: 500 },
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

medicineDispenseSchema.plugin(softDeletePlugin);

medicineDispenseSchema.index({ dispenseNo: 1 }, { unique: true });
medicineDispenseSchema.index({ patientId: 1, dispensedAt: -1 });
medicineDispenseSchema.index({ dispensedDateIST: 1, status: 1 });
medicineDispenseSchema.index({ invoiceId: 1 });

export const MedicineDispense = mongoose.model<MedicineDispenseDocument>(
  'MedicineDispense',
  medicineDispenseSchema,
);
