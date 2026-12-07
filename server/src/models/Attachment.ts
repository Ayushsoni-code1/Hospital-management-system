import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { AllowedMime } from '../services/storage.service.js';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export const ATTACHMENT_KINDS = ['report', 'xray', 'photo', 'consent'] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

export interface AttachmentDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  patientId: Types.ObjectId;
  visitId?: Types.ObjectId;
  kind: AttachmentKind;
  title?: string;
  originalName?: string;
  storageKey: string;
  mime: AllowedMime;
  size: number;
  uploadedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const attachmentSchema = new Schema<AttachmentDocument>(
  {
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
    visitId: { type: Schema.Types.ObjectId, ref: 'Visit', index: true },
    kind: { type: String, enum: ATTACHMENT_KINDS, required: true },
    title: { type: String, trim: true, maxlength: 160 },
    originalName: { type: String, trim: true, maxlength: 200 },
    storageKey: { type: String, required: true, trim: true },
    mime: {
      type: String,
      enum: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
      required: true,
    },
    size: { type: Number, required: true, min: 1 },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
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

attachmentSchema.index({ patientId: 1, createdAt: -1 });
attachmentSchema.plugin(softDeletePlugin);

export const Attachment = mongoose.model<AttachmentDocument>('Attachment', attachmentSchema);
