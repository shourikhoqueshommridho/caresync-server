import type { SupportedCurrency } from "./booking";

export const PAYMENT_TRANSACTION_STATUSES = [
  "INITIATED",
  "PENDING",
  "PAID",
  "FAILED",
  "CANCELLED",
  "REFUNDED",
] as const;
export type PaymentTransactionStatus = (typeof PAYMENT_TRANSACTION_STATUSES)[number];

/** States that represent a successful, non-reversible collection of funds. */
export const SUCCESSFUL_PAYMENT_STATUSES: readonly PaymentTransactionStatus[] = [
  "PAID",
  "REFUNDED",
];

/** States that may legitimately be transitioned to PAID by a verified provider event. */
export const PRE_PAID_PAYMENT_STATUSES: readonly PaymentTransactionStatus[] = [
  "INITIATED",
  "PENDING",
];

export const PAYMENT_RECONCILIATION_STATUSES = [
  "NONE",
  "MANUAL_REFUND_REQUIRED",
] as const;
export type PaymentReconciliationStatus =
  (typeof PAYMENT_RECONCILIATION_STATUSES)[number];

export interface VerifiedPaymentEvidence {
  /** Immutable event/reference identifier issued by the provider (never client-supplied success). */
  providerEventId: string;
  /** Provider settled amount in minor units; must match the payment record exactly. */
  amountMinorUnits: number;
  /** Provider settles in this currency; must match the payment record. */
  currency: SupportedCurrency;
  /** Server-side instant at which provider evidence was verified. */
  verifiedAt: Date;
}

export interface InitiatePaymentInput {
  appointmentId: string;
  idempotencyKey: string;
}

export interface SafePayment {
  id: string;
  appointmentId: string;
  patientId: string;
  operatorId?: string;
  amountMinorUnits: number;
  currency: SupportedCurrency;
  provider: string;
  providerReference?: string;
  status: PaymentTransactionStatus;
  reconciliationStatus: PaymentReconciliationStatus;
  reconciliationReason?: string;
  reconciliationFlaggedAt?: string;
  idempotencyKey: string;
  verifiedAt?: string;
  createdAt: string;
  updatedAt: string;
}
