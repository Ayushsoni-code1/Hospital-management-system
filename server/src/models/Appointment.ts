import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';
import { VISIT_TYPES, type VisitType } from './Visit.js';

export const APPOINTMENT_STATUSES = [
  'Scheduled',
  'Checked In',
  'Completed',
  'Missed',
  'Cancelled',
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export interface AppointmentDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  patientId: Types.ObjectId;
  doctorId: Types.ObjectId;
  scheduledDateIST: string;
  visitType: VisitType;
  reason: string;
  notes: string;
  status: AppointmentStatus;
  sourceVisitId?: Types.ObjectId;
  sourceNoteId?: Types.ObjectId;
  linkedVisitId?: Types.ObjectId;
  checkedInAt?: Date;
  cancelledReason?: string;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const appointmentSchema = new Schema<AppointmentDocument>(
  {
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    doctorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    scheduledDateIST: {
      type: String,
      required: true,
      trim: true,
      match: [/^\d{4}-\d{2}-\d{2}$/, 'Scheduled date must be YYYY-MM-DD in IST'],
    },
    visitType: { type: String, enum: VISIT_TYPES, required: true, default: 'follow-up' },
    reason: { type: String, trim: true, maxlength: 300, default: '' },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
    status: {
      type: String,
      enum: APPOINTMENT_STATUSES,
      required: true,
      default: 'Scheduled',
    },
    sourceVisitId: { type: Schema.Types.ObjectId, ref: 'Visit' },
    sourceNoteId: { type: Schema.Types.ObjectId, ref: 'ClinicalNote' },
    linkedVisitId: { type: Schema.Types.ObjectId, ref: 'Visit' },
    checkedInAt: { type: Date },
    cancelledReason: { type: String, trim: true, maxlength: 300 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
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

appointmentSchema.index({ scheduledDateIST: 1, status: 1, doctorId: 1 });
appointmentSchema.index({ patientId: 1, scheduledDateIST: 1 });
appointmentSchema.index({ sourceVisitId: 1 }, { sparse: true });
appointmentSchema.index({ sourceNoteId: 1 }, { sparse: true });
appointmentSchema.index({ linkedVisitId: 1 }, { sparse: true });

appointmentSchema.plugin(softDeletePlugin);

export const Appointment = mongoose.model<AppointmentDocument>('Appointment', appointmentSchema);
