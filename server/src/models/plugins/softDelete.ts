import type { ClientSession, Document, Query, Schema, Types } from 'mongoose';
import { ForbiddenError } from '../../utils/errors.js';

export interface SoftDeleteFields {
  isDeleted: boolean;
  deletedBy?: Types.ObjectId;
  deletedAt?: Date;
}

export function softDeletePlugin(schema: Schema): void {
  schema.add({
    isDeleted: { type: Boolean, default: false, index: true },
    deletedBy: { type: 'ObjectId', ref: 'User' },
    deletedAt: { type: Date },
  });

  const filterDeleted = function (this: Query<unknown, unknown>) {
    const opts = this.getOptions() as { includeDeleted?: boolean };
    if (!opts?.includeDeleted) {
      this.where({ isDeleted: { $ne: true } });
    }
  };

  schema.pre('find', filterDeleted);
  schema.pre('findOne', filterDeleted);
  schema.pre('countDocuments', filterDeleted);

  const rejectHardDelete = function () {
    throw new ForbiddenError('Hard delete is prohibited; use soft delete');
  };

  schema.pre('deleteOne', rejectHardDelete);
  schema.pre('deleteMany', rejectHardDelete);
  schema.pre('findOneAndDelete', rejectHardDelete);
  schema.pre('deleteOne', { document: true, query: false }, rejectHardDelete);
}

export async function markSoftDeleted<T extends Document & SoftDeleteFields>(
  doc: T,
  actorId: Types.ObjectId | string,
  session?: ClientSession,
): Promise<T> {
  doc.isDeleted = true;
  doc.deletedBy = actorId as Types.ObjectId;
  doc.deletedAt = new Date();
  await doc.save({ session });
  return doc;
}
