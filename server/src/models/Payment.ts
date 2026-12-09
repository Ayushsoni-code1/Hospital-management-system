import mongoose, { Schema, type Document, type Types } from 'mongoose';
import { softDeletePlugin, type SoftDeleteFields } from './plugins/softDelete.js';

export const PAYMENT_MODES = ['cash', 'upi', 'card', 'bank_transfer', 'cheque'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const REVERSAL_REQUEST_STATUSES = ['none', 'pending', 'approved', 'rejected'] as const;
export type ReversalRequestStatus = (typeof REVERSAL_REQUEST_STATUSES)[number];

export interface PaymentDocument extends Document<Types.ObjectId>, SoftDeleteFields {
  readonly id: string;
  receiptNo: string;
  financialYear: string;
  invoiceId: Types.ObjectId;
  patientId: Types.ObjectId;
  amountPaise: number;
  mode: PaymentMode;
  reference?: string;
  note?: string;
  receivedBy: Types.ObjectId;
  paidAt: Date;
  paidDateIST: string;
  reversalOf?: Types.ObjectId;
  reversalReason?: string;
  approvedBy?: Types.ObjectId;
  reversalRequestStatus: ReversalRequestStatus;
  reversalRequestedBy?: Types.ObjectId;
  reversalRequestedAt?: Date;
  reversalRequestReason?: string;
  reversalRejectedBy?: Types.ObjectId;
  reversalRejectedAt?: Date;
  reversalRejectionReason?: string;
  receiptPdfKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const paymentSchema = new Schema<PaymentDocument>(
  {
    receiptNo: { type: String, required: true, trim: true, maxlength: 40 },
    financialYear: { type: String, required: true, trim: true, maxlength: 16 },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', required: true },
    patientId: { type: Schema.Types.ObjectId, ref: 'Patient', required: true },
    amountPaise: {
      type: Number,
      required: true,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value !== 0,
        message: 'Payment amount must be a non-zero integer in paise',
      },
    },
    mode: { type: String, enum: PAYMENT_MODES, required: true },
    reference: { type: String, trim: true, maxlength: 120 },
    note: { type: String, trim: true, maxlength: 300 },
    receivedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    paidAt: { type: Date, required: true, default: Date.now },
    paidDateIST: {
      type: String,
      required: true,
      match: [/^\d{4}-\d{2}-\d{2}$/, 'paidDateIST must be YYYY-MM-DD in IST'],
    },
    reversalOf: { type: Schema.Types.ObjectId, ref: 'Payment' },
    reversalReason: { type: String, trim: true, maxlength: 300 },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reversalRequestStatus: {
      type: String,
      enum: REVERSAL_REQUEST_STATUSES,
      required: true,
      default: 'none',
    },
    reversalRequestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reversalRequestedAt: { type: Date },
    reversalRequestReason: { type: String, trim: true, maxlength: 300 },
    reversalRejectedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reversalRejectedAt: { type: Date },
    reversalRejectionReason: { type: String, trim: true, maxlength: 300 },
    receiptPdfKey: { type: String, trim: true },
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

paymentSchema.index({ receiptNo: 1 }, { unique: true });
paymentSchema.index({ invoiceId: 1, paidAt: 1 });
paymentSchema.index({ patientId: 1, paidAt: -1 });
paymentSchema.index({ paidDateIST: 1 });
paymentSchema.index(
  { reversalOf: 1 },
  {
    unique: true,
    partialFilterExpression: { reversalOf: { $type: 'objectId' }, isDeleted: false },
  },
);
paymentSchema.index({ reversalRequestStatus: 1 });

paymentSchema.plugin(softDeletePlugin);

export const Payment = mongoose.model<PaymentDocument>('Payment', paymentSchema);
