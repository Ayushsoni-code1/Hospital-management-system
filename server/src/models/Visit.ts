import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export const VISIT_STATUSES = [
  'Expected',
  'Arrived',
  'Waiting',
  'On Hold',
  'In Consultation',
  'Completed',
  'Cancelled',
  'No-show',
] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export const VISIT_TYPES = ['new', 'follow-up'] as const;
export type VisitType = (typeof VISIT_TYPES)[number];

export const HOLD_REASON_QUICK_PICKS = [
  'stepped out',
  'awaiting report',
  'payment pending',
  'doctor asked',
  'other',
] as const;
export type HoldReasonQuickPick = (typeof HOLD_REASON_QUICK_PICKS)[number];

export interface VisitStatusHistoryEntry {
  from: VisitStatus | null;
  to: VisitStatus;
  by?: Types.ObjectId;
  byName: string;
  at: Date;
  reason?: string;
}

export interface VisitVitals {
  tempC?: number;
  bpSystolic?: number;
  bpDiastolic?: number;
  pulseBpm?: number;
  spo2Pct?: number;
  weightKg?: number;
  heightCm?: number;
}

export interface VisitDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  patientId: Types.ObjectId;
  doctorId: Types.ObjectId;
  date: string;
  token?: number;
  type: VisitType;
  chiefComplaint: string;
  status: VisitStatus;
  holdReason?: string;
  statusHistory: VisitStatusHistoryEntry[];
  checkInAt?: Date;
  startedAt?: Date;
  endedAt?: Date;
  waitingAccumulatedMs: number;
  waitingSince?: Date;
  needsReview: boolean;
  reviewReason?: string;
  dayClosedAt?: Date;
  vitals?: VisitVitals;
  createdAt: Date;
  updatedAt: Date;
}

const statusHistorySchema = new Schema<VisitStatusHistoryEntry>(
  {
    from: { type: String, enum: [...VISIT_STATUSES, null], default: null },
    to: { type: String, enum: VISIT_STATUSES, required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, required: true, trim: true, maxlength: 120 },
    at: { type: Date, required: true, default: Date.now },
    reason: { type: String, trim: true, maxlength: 300 },
  },
  { _id: false },
);

const vitalsSchema = new Schema<VisitVitals>(
  {
    tempC: { type: Number, min: 25, max: 45 },
    bpSystolic: { type: Number, min: 40, max: 300 },
    bpDiastolic: { type: Number, min: 20, max: 200 },
    pulseBpm: { type: Number, min: 20, max: 250 },
    spo2Pct: { type: Number, min: 30, max: 100 },
    weightKg: { type: Number, min: 0.5, max: 400 },
    heightCm: { type: Number, min: 20, max: 260 },
  },
  { _id: false },
);

const visitSchema = new Schema<VisitDocument>(
  {
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    doctorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    date: {
      type: String,
      required: true,
      trim: true,
      match: [/^\d{4}-\d{2}-\d{2}$/, 'Visit date must be YYYY-MM-DD in IST'],
    },
    token: { type: Number, min: 1 },
    type: { type: String, enum: VISIT_TYPES, required: true, default: 'new' },
    chiefComplaint: { type: String, trim: true, maxlength: 400, default: '' },
    status: { type: String, enum: VISIT_STATUSES, required: true },
    holdReason: { type: String, trim: true, maxlength: 300 },
    statusHistory: { type: [statusHistorySchema], default: [] },
    checkInAt: { type: Date },
    startedAt: { type: Date },
    endedAt: { type: Date },
    waitingAccumulatedMs: { type: Number, required: true, default: 0, min: 0 },
    waitingSince: { type: Date },
    needsReview: { type: Boolean, required: true, default: false },
    reviewReason: { type: String, trim: true, maxlength: 300 },
    dayClosedAt: { type: Date },
    vitals: { type: vitalsSchema, default: undefined },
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

visitSchema.index({ date: 1, doctorId: 1, status: 1 });
visitSchema.index({ patientId: 1, createdAt: -1 });
visitSchema.index({ date: 1, doctorId: 1, token: 1 });
visitSchema.index({ needsReview: 1, date: 1 });

visitSchema.plugin(softDeletePlugin);

export const Visit = mongoose.model<VisitDocument>('Visit', visitSchema);
