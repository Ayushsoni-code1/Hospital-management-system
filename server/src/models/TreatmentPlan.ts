import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export const TREATMENT_PLAN_STATUSES = [
  'planned',
  'active',
  'in_progress',
  'completed',
  'cancelled',
] as const;
export type TreatmentPlanStatus = (typeof TREATMENT_PLAN_STATUSES)[number];

export interface TreatmentPlanDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  patientId: Types.ObjectId;
  doctorId: Types.ObjectId;
  title: string;
  description?: string;
  estimatedTotalPaise: number;
  status: TreatmentPlanStatus;
  createdAt: Date;
  updatedAt: Date;
}

const treatmentPlanSchema = new Schema<TreatmentPlanDocument>(
  {
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    doctorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 1000 },
    estimatedTotalPaise: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value >= 0,
        message: 'Estimated total must be a non-negative integer in paise',
      },
    },
    status: {
      type: String,
      enum: TREATMENT_PLAN_STATUSES,
      required: true,
      default: 'active',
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

treatmentPlanSchema.index({ patientId: 1, createdAt: -1 });
treatmentPlanSchema.index({ doctorId: 1, createdAt: -1 });

treatmentPlanSchema.plugin(softDeletePlugin);

export const TreatmentPlan = mongoose.model<TreatmentPlanDocument>(
  'TreatmentPlan',
  treatmentPlanSchema,
);
