import { Schema, model, type HydratedDocument, type Types } from "mongoose";
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "../types/booking";
import {
  PAYMENT_RECONCILIATION_STATUSES,
  PAYMENT_TRANSACTION_STATUSES,
  type PaymentReconciliationStatus,
  type PaymentTransactionStatus,
  type SafePayment,
} from "../types/payment";

export interface IPayment {
  appointmentId: Types.ObjectId;
  patientId: Types.ObjectId;
  operatorId?: Types.ObjectId;
  amountMinorUnits: number;
  currency: SupportedCurrency;
  provider: string;
  providerReference?: string;
  providerEventId?: string;
  status: PaymentTransactionStatus;
  reconciliationStatus: PaymentReconciliationStatus;
  reconciliationReason?: string;
  reconciliationFlaggedAt?: Date;
  idempotencyKey: string;
  verifiedAt?: Date;
  failureReason?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export type PaymentDocument = HydratedDocument<IPayment>;

const paymentSchema = new Schema<IPayment>(
  {
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      required: [true, "Appointment reference is required."],
    },
    patientId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Patient reference is required."],
    },
    operatorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    amountMinorUnits: {
      type: Number,
      required: [true, "Amount in minor units is required."],
      min: [0, "Amount cannot be negative."],
      validate: {
        validator: (value: number) => Number.isSafeInteger(value),
        message: "Amount must be an integer number of minor units.",
      },
    },
    currency: {
      type: String,
      enum: SUPPORTED_CURRENCIES,
      required: true,
      uppercase: true,
    },
    provider: {
      type: String,
      required: [true, "Provider identifier is required."],
      trim: true,
      minlength: [2, "Provider identifier is too short."],
      maxlength: [50, "Provider identifier is too long."],
    },
    providerReference: {
      type: String,
      trim: true,
    },
    providerEventId: {
      type: String,
      trim: true,
    },
    status: {
      type: String,
      enum: PAYMENT_TRANSACTION_STATUSES,
      default: "INITIATED",
      required: true,
    },
    reconciliationStatus: {
      type: String,
      enum: PAYMENT_RECONCILIATION_STATUSES,
      default: "NONE",
      required: true,
    },
    reconciliationReason: {
      type: String,
      trim: true,
      maxlength: [300, "Reconciliation reason is too long."],
    },
    reconciliationFlaggedAt: {
      type: Date,
    },
    idempotencyKey: {
      type: String,
      required: [true, "Idempotency key is required."],
      trim: true,
      minlength: [8, "Idempotency key is too short."],
      maxlength: [200, "Idempotency key is too long."],
    },
    verifiedAt: {
      type: Date,
    },
    failureReason: {
      type: String,
      trim: true,
      maxlength: [300, "Failure reason is too long."],
    },
    // Allow-listed, non-sensitive metadata only (no card data or provider secrets).
    metadata: {
      type: Schema.Types.Mixed,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["__v"];
        delete ret["providerEventId"];
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["__v"];
        delete ret["providerEventId"];
        return ret;
      },
    },
  },
);

paymentSchema.index({ idempotencyKey: 1 }, { unique: true });
paymentSchema.index({ providerEventId: 1 }, { unique: true, sparse: true });
paymentSchema.index({ providerReference: 1 }, { unique: true, sparse: true });
paymentSchema.index({ appointmentId: 1 }, { unique: true, partialFilterExpression: { status: "PAID" } });
paymentSchema.index(
  { appointmentId: 1, provider: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ["INITIATED", "PENDING"] } },
  },
);
paymentSchema.index({ patientId: 1, createdAt: -1 });
paymentSchema.index({ operatorId: 1, status: 1, verifiedAt: 1 });
paymentSchema.index({ reconciliationStatus: 1, reconciliationFlaggedAt: 1 });

export const Payment = model<IPayment>("Payment", paymentSchema);

export function toSafePayment(payment: PaymentDocument): SafePayment {
  const safe: SafePayment = {
    id: (payment._id as Types.ObjectId).toString(),
    appointmentId: payment.appointmentId.toString(),
    patientId: payment.patientId.toString(),
    amountMinorUnits: payment.amountMinorUnits,
    currency: payment.currency,
    provider: payment.provider,
    status: payment.status,
    reconciliationStatus: payment.reconciliationStatus ?? "NONE",
    idempotencyKey: payment.idempotencyKey,
    createdAt: payment.createdAt.toISOString(),
    updatedAt: payment.updatedAt.toISOString(),
  };
  if (payment.operatorId !== undefined) {
    safe.operatorId = payment.operatorId.toString();
  }
  if (payment.providerReference !== undefined && payment.providerReference.length > 0) {
    safe.providerReference = payment.providerReference;
  }
  if (payment.reconciliationReason !== undefined && payment.reconciliationReason.length > 0) {
    safe.reconciliationReason = payment.reconciliationReason;
  }
  if (payment.reconciliationFlaggedAt) {
    safe.reconciliationFlaggedAt = payment.reconciliationFlaggedAt.toISOString();
  }
  if (payment.verifiedAt) {
    safe.verifiedAt = payment.verifiedAt.toISOString();
  }
  return safe;
}
