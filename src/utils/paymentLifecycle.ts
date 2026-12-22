import type { AppointmentStatus, PaymentStatus, SupportedCurrency } from "../types/booking";
import {
  PRE_PAID_PAYMENT_STATUSES,
  type PaymentTransactionStatus,
  type VerifiedPaymentEvidence,
} from "../types/payment";

/**
 * Pure helper validating whether a payment can transition to PAID
 * upon receiving verified provider evidence.
 */
export function canMarkPaymentPaid(status: PaymentTransactionStatus): boolean {
  return PRE_PAID_PAYMENT_STATUSES.includes(status);
}

/**
 * Pure helper validating whether a payment can transition to FAILED.
 * PAID and REFUNDED payments can never be downgraded to FAILED.
 */
export function canMarkPaymentFailed(status: PaymentTransactionStatus): boolean {
  return PRE_PAID_PAYMENT_STATUSES.includes(status);
}

/**
 * Pure helper checking whether a verified webhook event is an idempotent replay
 * of an already-PAID payment (including payments flagged for manual refund reconciliation).
 */
export function isIdempotentPaidReplay(
  currentStatus: PaymentTransactionStatus,
  currentProviderEventId: string | undefined,
  incomingProviderEventId: string,
): boolean {
  return (
    currentStatus === "PAID" &&
    currentProviderEventId !== undefined &&
    currentProviderEventId === incomingProviderEventId
  );
}

export interface EvidenceMatchResult {
  match: boolean;
  code?: "PAYMENT_AMOUNT_MISMATCH" | "PAYMENT_CURRENCY_MISMATCH";
  message?: string;
}

/**
 * Validates verified provider settlement evidence against the persisted Payment record.
 * Protects against tampered, underpaid, overpaid, or cross-currency webhook payloads.
 */
export function doesVerifiedEvidenceMatchPayment(
  expected: { amountMinorUnits: number; currency: SupportedCurrency },
  evidence: Pick<VerifiedPaymentEvidence, "amountMinorUnits" | "currency">,
): EvidenceMatchResult {
  if (
    !Number.isSafeInteger(evidence.amountMinorUnits) ||
    evidence.amountMinorUnits < 0 ||
    evidence.amountMinorUnits !== expected.amountMinorUnits
  ) {
    return {
      match: false,
      code: "PAYMENT_AMOUNT_MISMATCH",
      message: "Verified payment amount does not match the payment record.",
    };
  }

  if (evidence.currency.toUpperCase() !== expected.currency.toUpperCase()) {
    return {
      match: false,
      code: "PAYMENT_CURRENCY_MISMATCH",
      message: "Verified payment currency does not match the payment record.",
    };
  }

  return { match: true };
}

/**
 * Only PENDING_PAYMENT appointments with UNPAID or FAILED paymentStatus may be
 * confirmed by a verified payment settlement. CANCELLED, EXPIRED, CONFIRMED,
 * IN_PROGRESS, and COMPLETED appointments must never be silently overwritten.
 */
export function isAppointmentEligibleForPaymentConfirmation(
  status: AppointmentStatus,
  paymentStatus: PaymentStatus,
): boolean {
  return (
    status === "PENDING_PAYMENT" &&
    (paymentStatus === "UNPAID" || paymentStatus === "FAILED")
  );
}

/**
 * Detects MongoDB errors raised when multi-document transactions are attempted
 * against a standalone topology rather than a replica set / mongos.
 */
export function isMongoTransactionUnsupportedError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  const message =
    typeof (error as { message?: unknown }).message === "string"
      ? (error as { message: string }).message
      : "";

  return (
    code === 20 ||
    message.includes("Transaction numbers are only allowed on a replica set") ||
    message.includes("Transactions are not supported")
  );
}
