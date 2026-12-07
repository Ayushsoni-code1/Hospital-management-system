import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export interface PrescriptionLine {
  drug: string;
  dose: string;
  frequency: string;
  duration: string;
  instructions?: string;
}

export interface ClinicalNoteDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  doctorId: Types.ObjectId;
  diagnosis?: string;
  treatmentDone?: string;
  prescription: PrescriptionLine[];
  sharedNotes?: string;
  privateNote?: string;
  followUpDate?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const prescriptionLineSchema = new Schema<PrescriptionLine>(
  {
    drug: { type: String, required: true, trim: true, maxlength: 160 },
    dose: { type: String, trim: true, maxlength: 120, default: '' },
    frequency: { type: String, trim: true, maxlength: 120, default: '' },
    duration: { type: String, trim: true, maxlength: 120, default: '' },
    instructions: { type: String, trim: true, maxlength: 300 },
  },
  { _id: false },
);

const clinicalNoteSchema = new Schema<ClinicalNoteDocument>(
  {
    visitId: { type: Schema.Types.ObjectId, ref: 'Visit', required: true },
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    doctorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    diagnosis: { type: String, trim: true, maxlength: 500 },
    treatmentDone: { type: String, trim: true, maxlength: 1000 },
    prescription: { type: [prescriptionLineSchema], default: [] },
    sharedNotes: { type: String, trim: true, maxlength: 4000 },
    privateNote: { type: String, trim: true, maxlength: 4000 },
    followUpDate: { type: Date },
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

clinicalNoteSchema.index(
  { visitId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
clinicalNoteSchema.index({ patientId: 1, createdAt: -1 });
clinicalNoteSchema.index({ doctorId: 1, createdAt: -1 });

clinicalNoteSchema.plugin(softDeletePlugin);

export const ClinicalNote = mongoose.model<ClinicalNoteDocument>(
  'ClinicalNote',
  clinicalNoteSchema,
);
