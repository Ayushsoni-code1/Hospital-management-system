import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export interface KioskTokenEntry {
  tokenHash: string;
  label: string;
  createdBy: Types.ObjectId;
  createdAt: Date;
  revokedAt?: Date;
}

export interface ClinicSettingsDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  singletonKey: string;
  name: string;
  address: string;
  phone: string;
  registrationNo: string;
  gstin?: string;
  logoKey?: string;
  stampKey?: string;
  invoicePrefix: string;
  receiptPrefix: string;
  singleConsultationPerDoctor: boolean;
  showcasePublic: boolean;
  kioskTokens: KioskTokenEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const kioskTokenSchema = new Schema<KioskTokenEntry>(
  {
    tokenHash: { type: String, required: true, select: false },
    label: { type: String, required: true, trim: true, maxlength: 80 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdAt: { type: Date, required: true, default: Date.now },
    revokedAt: { type: Date },
  },
  { _id: true },
);

const clinicSettingsSchema = new Schema<ClinicSettingsDocument>(
  {
    singletonKey: { type: String, required: true, default: 'default', unique: true },
    name: { type: String, required: true, trim: true, maxlength: 160, default: 'Arogya Clinic' },
    address: { type: String, trim: true, maxlength: 400, default: '' },
    phone: { type: String, trim: true, maxlength: 20, default: '' },
    registrationNo: { type: String, trim: true, maxlength: 80, default: '' },
    gstin: { type: String, trim: true, maxlength: 20 },
    logoKey: { type: String, trim: true },
    stampKey: { type: String, trim: true },
    invoicePrefix: { type: String, required: true, trim: true, maxlength: 16, default: 'INV' },
    receiptPrefix: { type: String, required: true, trim: true, maxlength: 16, default: 'REC' },
    singleConsultationPerDoctor: { type: Boolean, default: true },
    showcasePublic: { type: Boolean, default: false },
    kioskTokens: { type: [kioskTokenSchema], default: [] },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret.__v;
        delete ret.singletonKey;
        return ret;
      },
    },
  },
);

clinicSettingsSchema.plugin(softDeletePlugin);

export const ClinicSettings = mongoose.model<ClinicSettingsDocument>(
  'ClinicSettings',
  clinicSettingsSchema,
);
