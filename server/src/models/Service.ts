import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export interface ServiceDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  name: string;
  category: string;
  defaultPricePaise: number;
  taxPct: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const serviceSchema = new Schema<ServiceDocument>(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    category: { type: String, trim: true, maxlength: 80, default: '' },
    defaultPricePaise: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value >= 0,
        message: 'Default price must be a non-negative integer in paise',
      },
    },
    taxPct: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: 100,
    },
    isActive: { type: Boolean, required: true, default: true },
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

serviceSchema.index({ isActive: 1, name: 1 });

serviceSchema.plugin(softDeletePlugin);

export const Service = mongoose.model<ServiceDocument>('Service', serviceSchema);
