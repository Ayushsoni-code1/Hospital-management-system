import mongoose, { Schema, type Document, type Types } from 'mongoose';

export interface AuthSessionDocument extends Document<Types.ObjectId> {
  readonly id: string;
  userId: Types.ObjectId;
  refreshTokenHash: string;
  lastActivityAt: Date;
  expiresAt: Date;
  revokedAt?: Date;
  ip: string;
  userAgent?: string;
  createdAt: Date;
  updatedAt: Date;
}

const authSessionSchema = new Schema<AuthSessionDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    refreshTokenHash: { type: String, required: true, select: false },
    lastActivityAt: { type: Date, required: true, default: Date.now },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
    ip: { type: String, required: true },
    userAgent: { type: String },
  },
  {
    timestamps: true,
  },
);

authSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AuthSession = mongoose.model<AuthSessionDocument>('AuthSession', authSessionSchema);
