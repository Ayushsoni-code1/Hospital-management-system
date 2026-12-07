import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { ROLES, type Role } from '../config/roles.js';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export interface DoctorProfile {
  speciality?: string;
  registrationNo?: string;
  signatureKey?: string;
  allowSignatureOnBills: boolean;
}

export interface UserDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  name: string;
  email: string;
  mobile: string;
  passwordHash: string;
  roles: Role[];
  doctorProfile?: DoctorProfile;
  isActive: boolean;
  lastLoginAt?: Date;
  failedLoginAttempts: number;
  lockedUntil?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const doctorProfileSchema = new Schema<DoctorProfile>(
  {
    speciality: { type: String, trim: true },
    registrationNo: { type: String, trim: true },
    signatureKey: { type: String, trim: true },
    allowSignatureOnBills: { type: Boolean, default: false },
  },
  { _id: false },
);

const userSchema = new Schema<UserDocument>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
    },
    mobile: {
      type: String,
      required: true,
      trim: true,
      match: [/^\+91\d{10}$/, 'Mobile must be in +91XXXXXXXXXX format'],
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    roles: {
      type: [String],
      enum: ROLES,
      required: true,
      validate: {
        validator: (arr: unknown) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one role is required',
      },
    },
    doctorProfile: {
      type: doctorProfileSchema,
      default: undefined,
    },
    isActive: { type: Boolean, default: true, index: true },
    lastLoginAt: { type: Date },
    failedLoginAttempts: { type: Number, default: 0, min: 0 },
    lockedUntil: { type: Date },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret.passwordHash;
        delete ret.__v;
        return ret;
      },
    },
  },
);

userSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { isDeleted: false } });
userSchema.plugin(softDeletePlugin);

export const User = mongoose.model<UserDocument>('User', userSchema);
