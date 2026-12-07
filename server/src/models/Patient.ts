import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export const PATIENT_GENDERS = ['male', 'female', 'other'] as const;
export type PatientGender = (typeof PATIENT_GENDERS)[number];

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

export const ID_PROOF_TYPES = [
  'aadhaar',
  'pan',
  'passport',
  'voter_id',
  'driving_license',
  'other',
] as const;
export type IdProofType = (typeof ID_PROOF_TYPES)[number];

export const PRESCRIBED_BY_OPTIONS = ['this_clinic', 'other_doctor', 'self'] as const;
export type PrescribedBy = (typeof PRESCRIBED_BY_OPTIONS)[number];

export interface PatientAddress {
  line?: string;
  city?: string;
  pin?: string;
}

export interface EmergencyContact {
  name?: string;
  relation?: string;
  mobile?: string;
}

export interface PatientIdProof {
  type: IdProofType;
  last4: string;
}

export interface OtherMedicationEntry {
  _id: Types.ObjectId;
  name: string;
  dose?: string;
  prescribedBy: PrescribedBy;
  since?: string;
  active: boolean;
  updatedBy?: Types.ObjectId;
  updatedAt: Date;
}

export interface OtherTreatmentEntry {
  _id: Types.ObjectId;
  description: string;
  provider?: string;
  prescribedBy: PrescribedBy;
  since?: string;
  active: boolean;
  updatedBy?: Types.ObjectId;
  updatedAt: Date;
}

export interface PatientConsent {
  given: boolean;
  givenAt: Date;
  recordedBy: string;
  recordedById?: Types.ObjectId;
}

export interface PatientDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  uhid: string;
  name: string;
  gender: PatientGender;
  dob?: Date;
  ageYears?: number;
  mobile: string;
  altMobile?: string;
  email?: string;
  address?: PatientAddress;
  bloodGroup?: BloodGroup;
  emergencyContact?: EmergencyContact;
  referredBy?: string;
  idProof?: PatientIdProof;
  photoKey?: string;
  allergies: string[];
  chronicConditions: string[];
  otherMedications: OtherMedicationEntry[];
  otherTreatments: OtherTreatmentEntry[];
  consent: PatientConsent;
  initialChiefComplaint?: string;
  createdAt: Date;
  updatedAt: Date;
}

const addressSchema = new Schema<PatientAddress>(
  {
    line: { type: String, trim: true, maxlength: 240 },
    city: { type: String, trim: true, maxlength: 80 },
    pin: {
      type: String,
      trim: true,
      match: [/^\d{6}$/, 'PIN code must be 6 digits'],
    },
  },
  { _id: false },
);

const emergencyContactSchema = new Schema<EmergencyContact>(
  {
    name: { type: String, trim: true, maxlength: 120 },
    relation: { type: String, trim: true, maxlength: 60 },
    mobile: {
      type: String,
      trim: true,
      match: [/^\+91\d{10}$/, 'Emergency contact mobile must be +91 followed by 10 digits'],
    },
  },
  { _id: false },
);

const idProofSchema = new Schema<PatientIdProof>(
  {
    type: { type: String, enum: ID_PROOF_TYPES, required: true },
    last4: {
      type: String,
      required: true,
      trim: true,
      match: [/^[A-Za-z0-9]{4}$/, 'ID proof must keep the last 4 characters only'],
    },
  },
  { _id: false },
);

const otherMedicationSchema = new Schema<OtherMedicationEntry>(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    dose: { type: String, trim: true, maxlength: 120 },
    prescribedBy: {
      type: String,
      enum: PRESCRIBED_BY_OPTIONS,
      required: true,
      default: 'other_doctor',
    },
    since: { type: String, trim: true, maxlength: 80 },
    active: { type: Boolean, required: true, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedAt: { type: Date, required: true, default: Date.now },
  },
  { _id: true },
);

const otherTreatmentSchema = new Schema<OtherTreatmentEntry>(
  {
    description: { type: String, required: true, trim: true, maxlength: 240 },
    provider: { type: String, trim: true, maxlength: 160 },
    prescribedBy: {
      type: String,
      enum: PRESCRIBED_BY_OPTIONS,
      required: true,
      default: 'other_doctor',
    },
    since: { type: String, trim: true, maxlength: 80 },
    active: { type: Boolean, required: true, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedAt: { type: Date, required: true, default: Date.now },
  },
  { _id: true },
);

const consentSchema = new Schema<PatientConsent>(
  {
    given: {
      type: Boolean,
      required: true,
      validate: {
        validator: (val: boolean) => val === true,
        message: 'Patient consent is required for registration',
      },
    },
    givenAt: { type: Date, required: true },
    recordedBy: { type: String, required: true, trim: true, maxlength: 120 },
    recordedById: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false },
);

const patientSchema = new Schema<PatientDocument>(
  {
    uhid: { type: String, required: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    gender: { type: String, enum: PATIENT_GENDERS, required: true },
    dob: { type: Date },
    ageYears: { type: Number, min: 0, max: 130 },
    mobile: {
      type: String,
      required: true,
      trim: true,
      match: [/^\+91\d{10}$/, 'Mobile must be in +91XXXXXXXXXX format'],
    },
    altMobile: {
      type: String,
      trim: true,
      match: [/^\+91\d{10}$/, 'Alternate mobile must be in +91XXXXXXXXXX format'],
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 254,
    },
    address: { type: addressSchema, default: undefined },
    bloodGroup: { type: String, enum: BLOOD_GROUPS },
    emergencyContact: { type: emergencyContactSchema, default: undefined },
    referredBy: { type: String, trim: true, maxlength: 160 },
    idProof: { type: idProofSchema, default: undefined },
    photoKey: { type: String, trim: true },
    allergies: { type: [String], default: [] },
    chronicConditions: { type: [String], default: [] },
    otherMedications: { type: [otherMedicationSchema], default: [] },
    otherTreatments: { type: [otherTreatmentSchema], default: [] },
    consent: { type: consentSchema, required: true },
    initialChiefComplaint: { type: String, trim: true, maxlength: 400 },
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

patientSchema.pre('validate', function () {
  if (!this.dob && (this.ageYears === undefined || this.ageYears === null)) {
    this.invalidate('dob', 'Either date of birth or age in years is required');
  }
});

patientSchema.index({ uhid: 1 }, { unique: true });
patientSchema.index({ mobile: 1 });
patientSchema.index({ name: 'text' });
patientSchema.index({ name: 1 });
patientSchema.index({ createdAt: -1 });

patientSchema.plugin(softDeletePlugin);

export const Patient = mongoose.model<PatientDocument>('Patient', patientSchema);
