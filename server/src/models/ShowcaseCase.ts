import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { PATIENT_GENDERS, type PatientGender } from './Patient.js';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export const SHOWCASE_STATUSES = ['Draft', 'Pending approval', 'Published', 'Unpublished'] as const;
export type ShowcaseStatus = (typeof SHOWCASE_STATUSES)[number];

export const SHOWCASE_IMAGE_KINDS = ['before', 'after'] as const;
export type ShowcaseImageKind = (typeof SHOWCASE_IMAGE_KINDS)[number];

export const MAX_SHOWCASE_IMAGES = 6;

export interface ShowcaseStory {
  problem: string;
  treatment: string;
  outcome: string;
}

export interface ShowcaseImage {
  _id: Types.ObjectId;
  key: string;
  caption: string;
  alt: string;
  kind: ShowcaseImageKind;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  size: number;
}

export interface ShowcaseConsent {
  obtained: boolean;
  date?: Date;
  recordedBy?: string;
  recordedById?: Types.ObjectId;
  fileKey?: string;
  fileMime?: string;
  fileSize?: number;
  withdrawnAt?: Date;
  withdrawnBy?: Types.ObjectId;
  withdrawalReason?: string;
}

export interface ShowcaseCaseDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  doctorId: Types.ObjectId;
  title: string;
  tags: string[];
  story: ShowcaseStory;
  durationText: string;
  ageBand?: string;
  gender?: PatientGender;
  identifiersRemoved: boolean;
  images: ShowcaseImage[];
  consent: ShowcaseConsent;
  status: ShowcaseStatus;
  submittedAt?: Date;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  publishedAt?: Date;
  unpublishedAt?: Date;
  unpublishedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const showcaseStorySchema = new Schema<ShowcaseStory>(
  {
    problem: { type: String, trim: true, maxlength: 2000, default: '' },
    treatment: { type: String, trim: true, maxlength: 2000, default: '' },
    outcome: { type: String, trim: true, maxlength: 2000, default: '' },
  },
  { _id: false },
);

const showcaseImageSchema = new Schema<ShowcaseImage>(
  {
    key: { type: String, required: true, trim: true },
    caption: { type: String, trim: true, maxlength: 240, default: '' },
    alt: { type: String, required: true, trim: true, minlength: 1, maxlength: 240 },
    kind: { type: String, enum: SHOWCASE_IMAGE_KINDS, required: true },
    mime: { type: String, enum: ['image/jpeg', 'image/png', 'image/webp'], required: true },
    size: { type: Number, required: true, min: 1 },
  },
  { _id: true },
);

const showcaseConsentSchema = new Schema<ShowcaseConsent>(
  {
    obtained: { type: Boolean, required: true, default: false },
    date: { type: Date },
    recordedBy: { type: String, trim: true, maxlength: 120 },
    recordedById: { type: Schema.Types.ObjectId, ref: 'User' },
    fileKey: { type: String, trim: true },
    fileMime: { type: String, trim: true, maxlength: 80 },
    fileSize: { type: Number, min: 1 },
    withdrawnAt: { type: Date },
    withdrawnBy: { type: Schema.Types.ObjectId, ref: 'User' },
    withdrawalReason: { type: String, trim: true, maxlength: 400 },
  },
  { _id: false },
);

const showcaseCaseSchema = new Schema<ShowcaseCaseDocument>(
  {
    doctorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 160 },
    tags: { type: [String], default: [] },
    story: { type: showcaseStorySchema, required: true, default: () => ({}) },
    durationText: { type: String, trim: true, maxlength: 120, default: '' },
    ageBand: { type: String, trim: true, maxlength: 40 },
    gender: { type: String, enum: PATIENT_GENDERS },
    identifiersRemoved: { type: Boolean, required: true, default: false },
    images: {
      type: [showcaseImageSchema],
      default: [],
      validate: {
        validator: (imgs: ShowcaseImage[]) =>
          Array.isArray(imgs) && imgs.length <= MAX_SHOWCASE_IMAGES,
        message: `At most ${MAX_SHOWCASE_IMAGES} images are allowed per showcase case`,
      },
    },
    consent: { type: showcaseConsentSchema, required: true, default: () => ({ obtained: false }) },
    status: { type: String, enum: SHOWCASE_STATUSES, required: true, default: 'Draft' },
    submittedAt: { type: Date },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    publishedAt: { type: Date },
    unpublishedAt: { type: Date },
    unpublishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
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

showcaseCaseSchema.index({ doctorId: 1, status: 1, updatedAt: -1 });
showcaseCaseSchema.index({ status: 1, publishedAt: -1 });
showcaseCaseSchema.index({ tags: 1, status: 1 });

showcaseCaseSchema.plugin(softDeletePlugin);

export const ShowcaseCase = mongoose.model<ShowcaseCaseDocument>(
  'ShowcaseCase',
  showcaseCaseSchema,
);
