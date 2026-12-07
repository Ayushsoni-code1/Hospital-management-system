import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { ForbiddenError } from '../utils/errors.js';

export interface AuditLogDocument extends Document {
  actorId?: Types.ObjectId;
  actorRoles: string[];
  action: string;
  entity: string;
  entityId?: string;
  diff?: Record<string, unknown>;
  ip: string;
  userAgent?: string;
  at: Date;
}

const auditLogSchema = new Schema<AuditLogDocument>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    actorRoles: { type: [String], default: [] },
    action: { type: String, required: true, trim: true, index: true },
    entity: { type: String, required: true, trim: true, index: true },
    entityId: { type: String, trim: true, index: true },
    diff: { type: Schema.Types.Mixed },
    ip: { type: String, required: true },
    userAgent: { type: String },
    at: { type: Date, required: true, default: Date.now, index: true },
  },
  {
    versionKey: false,
  },
);

auditLogSchema.index({ entity: 1, entityId: 1, at: -1 });

const rejectMutation = function () {
  throw new ForbiddenError('Audit logs are append-only and cannot be modified or deleted');
};

auditLogSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate'], rejectMutation);
auditLogSchema.pre(['deleteOne', 'deleteMany', 'findOneAndDelete'], rejectMutation);

export const AuditLog = mongoose.model<AuditLogDocument>('AuditLog', auditLogSchema);
