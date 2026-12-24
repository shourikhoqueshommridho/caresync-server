import crypto from "node:crypto";
import mongoose, { Types, type ClientSession } from "mongoose";
import { Appointment } from "../models/Appointment";
import { DoctorProfessionalProfile } from "../models/DoctorProfessionalProfile";
import { Payment, toSafePayment, type PaymentDocument } from "../models/Payment";
import { Slot } from "../models/Slot";
import { User } from "../models/User";
import type { PaginationMeta } from "../types/booking";
import {
  PRE_PAID_PAYMENT_STATUSES,
  type InitiatePaymentInput,
  type SafePayment,
  type VerifiedPaymentEvidence,
} from "../types/payment";
import { AppError } from "../utils/appError";
import { buildPagination } from "../utils/pagination";
import { CONSULTATION_MODE_FEE_MINOR_UNITS } from "../utils/consultationPricing";
import {
  canMarkPaymentPaid,
  doesVerifiedEvidenceMatchPayment,
  isIdempotentPaidReplay,
  isMongoTransactionUnsupportedError,
} from "../utils/paymentLifecycle";

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

export interface PaymentListResponseData {
  payments: SafePayment[];
  pagination: PaginationMeta;
}

/**
 * Provider-neutral payment initiation foundation.
 * Amount and currency are always derived from the persisted Appointment record.
 * Never marks a payment PAID or an appointment CONFIRMED.
 */
export async function initiatePayment(
  patientId: string,
  input: InitiatePaymentInput,
  provider: string,
): Promise<{ payment: SafePayment }> {
  const existingByKey = await Payment.findOne({ idempotencyKey: input.idempotencyKey });
  if (existingByKey) {
    if (
      existingByKey.patientId.toString() !== patientId ||
      existingByKey.appointmentId.toString() !== input.appointmentId
    ) {
      throw new AppError(
        "Idempotency key has already been used for a different payment request.",
        409,
        "IDEMPOTENCY_KEY_CONFLICT",
      );
    }
    return { payment: toSafePayment(existingByKey) };
  }

  const appointment = await Appointment.findById(input.appointmentId);
  if (!appointment) {
    throw new AppError("Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
  }

  if (appointment.patientId.toString() !== patientId) {
    throw new AppError(
      "You do not have permission to initiate payment for this appointment.",
      403,
      "FORBIDDEN",
    );
  }

  if (appointment.status !== "PENDING_PAYMENT") {
    throw new AppError(
      `Appointment in status "${appointment.status}" is not awaiting payment.`,
      409,
      "APPOINTMENT_NOT_PAYABLE",
    );
  }

  if (appointment.paymentStatus !== "UNPAID" && appointment.paymentStatus !== "FAILED") {
    throw new AppError(
      `Appointment payment status "${appointment.paymentStatus}" cannot be initiated again.`,
      409,
      "PAYMENT_NOT_INITIATABLE",
    );
  }

  try {
    const payment = await Payment.create({
      appointmentId: appointment._id as Types.ObjectId,
      patientId: new Types.ObjectId(patientId),
      operatorId: appointment.operatorId,
      amountMinorUnits: appointment.feeMinorUnits,
      currency: appointment.currency,
      provider: provider.trim(),
      status: "INITIATED",
      idempotencyKey: input.idempotencyKey.trim(),
    });

    return { payment: toSafePayment(payment) };
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const replay = await Payment.findOne({ idempotencyKey: input.idempotencyKey });
      if (
        replay &&
        replay.patientId.toString() === patientId &&
        replay.appointmentId.toString() === input.appointmentId
      ) {
        return { payment: toSafePayment(replay) };
      }
      throw new AppError(
        "A conflicting payment record already exists.",
        409,
        "PAYMENT_CONFLICT",
      );
    }
    throw error;
  }
}

async function executeVerifiedSettlement(
  paymentId: string,
  evidence: VerifiedPaymentEvidence,
  session?: ClientSession,
): Promise<PaymentDocument> {
  const existingQuery = Payment.findById(paymentId);
  if (session) existingQuery.session(session);
  const existing = await existingQuery;

  if (!existing) {
    throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
  }

  // Validate evidence amount & currency against the trusted persisted Payment record
  // before replay return or any state transition.
  const matchCheck = doesVerifiedEvidenceMatchPayment(
    { amountMinorUnits: existing.amountMinorUnits, currency: existing.currency },
    evidence,
  );
  if (!matchCheck.match) {
    throw new AppError(
      matchCheck.message ?? "Verified payment evidence does not match the payment record.",
      409,
      matchCheck.code ?? "PAYMENT_EVIDENCE_MISMATCH",
    );
  }

  // Idempotent replay for the exact same providerEventId (whether confirmed or
  // already flagged MANUAL_REFUND_REQUIRED).
  if (isIdempotentPaidReplay(existing.status, existing.providerEventId, evidence.providerEventId)) {
    return existing;
  }

  // Never downgrade or overwrite PAID, REFUNDED, FAILED, or CANCELLED payments.
  if (!canMarkPaymentPaid(existing.status)) {
    throw new AppError(
      `Payment in status "${existing.status}" cannot be marked PAID.`,
      409,
      "PAYMENT_INVALID_TRANSITION",
    );
  }

  const paidPayment = await Payment.findOneAndUpdate(
    {
      _id: existing._id,
      status: { $in: [...PRE_PAID_PAYMENT_STATUSES] },
    },
    {
      $set: {
        status: "PAID",
        providerEventId: evidence.providerEventId,
        verifiedAt: evidence.verifiedAt,
        reconciliationStatus: "NONE",
      },
      $unset: {
        reconciliationReason: 1,
        reconciliationFlaggedAt: 1,
      },
    },
    {
      returnDocument: "after",
      runValidators: true,
      ...(session ? { session } : {}),
    },
  );

  if (!paidPayment) {
    const rereadQuery = Payment.findById(existing._id);
    if (session) rereadQuery.session(session);
    const reread = await rereadQuery;

    if (
      reread &&
      isIdempotentPaidReplay(reread.status, reread.providerEventId, evidence.providerEventId)
    ) {
      return reread;
    }

    throw new AppError(
      `Payment in status "${reread?.status ?? existing.status}" cannot be marked PAID.`,
      409,
      "PAYMENT_INVALID_TRANSITION",
    );
  }

  // Attempt atomic guarded confirmation of the appointment.
  // Only PENDING_PAYMENT/(UNPAID|FAILED) appointments may transition to CONFIRMED/PAID.
  const confirmQuery = Appointment.findOneAndUpdate(
    {
      _id: paidPayment.appointmentId,
      status: "PENDING_PAYMENT",
      paymentStatus: { $in: ["UNPAID", "FAILED"] },
    },
    {
      $set: {
        status: "CONFIRMED",
        paymentStatus: "PAID",
      },
    },
    {
      returnDocument: "after",
      ...(session ? { session } : {}),
    },
  ).select("+reservationToken");

  const confirmedAppointment = await confirmQuery;

  if (confirmedAppointment) {
    if (confirmedAppointment.reservationToken) {
      await Slot.updateOne(
        {
          _id: confirmedAppointment.slotId,
          status: "RESERVED",
          reservationToken: confirmedAppointment.reservationToken,
        },
        {
          $set: { status: "BOOKED" },
        },
        session ? { session } : {},
      );
    }
    return paidPayment;
  }

  // Provider confirmed settlement, but the appointment could not be confirmed
  // (e.g. CANCELLED, EXPIRED, or already CONFIRMED/PAID by another payment).
  // Never falsely confirm the appointment and never fake a refund; persist an
  // explicit reconciliation flag for manual refund handling.
  const appointmentCheckQuery = Appointment.findById(paidPayment.appointmentId).select(
    "status paymentStatus",
  );
  if (session) appointmentCheckQuery.session(session);
  const appointmentState = await appointmentCheckQuery;

  const reconciliationReason = appointmentState
    ? `Appointment was ineligible for confirmation (status=${appointmentState.status}, paymentStatus=${appointmentState.paymentStatus}).`
    : "Associated appointment record was not found during settlement.";

  const flaggedPayment = await Payment.findOneAndUpdate(
    {
      _id: paidPayment._id,
      status: "PAID",
      providerEventId: evidence.providerEventId,
    },
    {
      $set: {
        reconciliationStatus: "MANUAL_REFUND_REQUIRED",
        reconciliationReason: reconciliationReason.slice(0, 300),
        reconciliationFlaggedAt: evidence.verifiedAt,
      },
    },
    {
      returnDocument: "after",
      runValidators: true,
      ...(session ? { session } : {}),
    },
  );

  return flaggedPayment ?? paidPayment;
}

/**
 * Internal, provider-verified transition helper.
 * MUST only be invoked by a signature-verified webhook/IPN handler once real
 * provider credentials are configured — never directly from a browser redirect.
 *
 * Consistency strategy:
 * - Uses a MongoDB multi-document transaction (`startSession` + `withTransaction`)
 *   when connected to a replica set or mongos so Payment, Appointment, and Slot
 *   updates commit or roll back together.
 * - Falls back explicitly to the recoverable conditional state machine on
 *   standalone MongoDB topologies where transactions are unsupported (error code 20):
 *   Payment is claimed atomically first, Appointment is confirmed conditionally,
 *   and ineligible appointments immediately flag `reconciliationStatus = "MANUAL_REFUND_REQUIRED"`.
 *   Limitation: on standalone MongoDB, a hard process crash between the Payment
 *   and Appointment writes requires a reconciliation job to inspect `PAID` payments
 *   whose appointments remain unconfirmed.
 */
export async function applyVerifiedPaymentEvidence(
  paymentId: string,
  evidence: VerifiedPaymentEvidence,
): Promise<{ payment: SafePayment }> {
  const session = await mongoose.startSession();
  try {
    let settled: PaymentDocument | undefined;
    try {
      await session.withTransaction(async () => {
        settled = await executeVerifiedSettlement(paymentId, evidence, session);
      });
    } catch (error) {
      if (!isMongoTransactionUnsupportedError(error)) {
        throw error;
      }
      // Standalone topology fallback (no replica set transaction support).
      settled = await executeVerifiedSettlement(paymentId, evidence);
    }

    if (!settled) {
      throw new AppError(
        "Payment settlement did not produce a persisted result.",
        500,
        "PAYMENT_SETTLEMENT_ERROR",
      );
    }

    return { payment: toSafePayment(settled) };
  } finally {
    await session.endSession();
  }
}

/**
 * Records a provider-reported payment failure without affecting PAID/REFUNDED records.
 */
export async function recordFailedPayment(
  paymentId: string,
  providerEventId: string,
  failureReason: string,
): Promise<{ payment: SafePayment }> {
  const failed = await Payment.findOneAndUpdate(
    {
      _id: paymentId,
      status: { $in: [...PRE_PAID_PAYMENT_STATUSES] },
    },
    {
      $set: {
        status: "FAILED",
        providerEventId,
        failureReason: failureReason.trim().slice(0, 300),
      },
    },
    { returnDocument: "after", runValidators: true },
  );

  if (!failed) {
    const existing = await Payment.findById(paymentId).select("status");
    if (!existing) {
      throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
    }
    throw new AppError(
      `Payment in status "${existing.status}" cannot be marked FAILED.`,
      409,
      "PAYMENT_INVALID_TRANSITION",
    );
  }

  await Appointment.updateOne(
    {
      _id: failed.appointmentId,
      status: "PENDING_PAYMENT",
      paymentStatus: "UNPAID",
    },
    {
      $set: { paymentStatus: "FAILED" },
    },
  );

  return { payment: toSafePayment(failed) };
}

export async function listPatientPayments(
  patientId: string,
  page: number,
  limit: number,
): Promise<PaymentListResponseData> {
  const filter = { patientId: new Types.ObjectId(patientId) };
  const skip = (page - 1) * limit;

  const [payments, total] = await Promise.all([
    Payment.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit),
    Payment.countDocuments(filter),
  ]);

  return {
    payments: payments.map(toSafePayment),
    pagination: buildPagination(page, limit, total),
  };
}

/**
 * Records a user- or gateway-cancelled payment attempt without overwriting
 * PAID or REFUNDED payments or confirming the appointment.
 */
export async function recordCancelledPayment(
  paymentId: string,
  providerEventId: string,
  reason = "Payment was cancelled by the user.",
): Promise<{ payment: SafePayment }> {
  const existing = await Payment.findById(paymentId);
  if (!existing) {
    throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
  }

  if (existing.status === "CANCELLED") {
    return { payment: toSafePayment(existing) };
  }

  if (!PRE_PAID_PAYMENT_STATUSES.includes(existing.status)) {
    throw new AppError(
      `Payment in status "${existing.status}" cannot be marked CANCELLED.`,
      409,
      "PAYMENT_INVALID_TRANSITION",
    );
  }

  const cancelled = await Payment.findOneAndUpdate(
    {
      _id: paymentId,
      status: { $in: [...PRE_PAID_PAYMENT_STATUSES] },
    },
    {
      $set: {
        status: "CANCELLED",
        providerEventId,
        failureReason: reason.trim().slice(0, 300),
      },
    },
    { returnDocument: "after", runValidators: true },
  );

  if (!cancelled) {
    const reread = await Payment.findById(paymentId);
    if (reread && reread.status === "CANCELLED") {
      return { payment: toSafePayment(reread) };
    }
    throw new AppError(
      `Payment in status "${reread?.status ?? existing.status}" cannot be marked CANCELLED.`,
      409,
      "PAYMENT_INVALID_TRANSITION",
    );
  }

  return { payment: toSafePayment(cancelled) };
}

export interface SslcommerzCheckoutResult {
  payment: SafePayment;
  gatewayUrl: string;
  tranId: string;
}

const STALE_INITIATED_MS = 2 * 60 * 1000;
export const PENDING_SESSION_TTL_MS = 5 * 60 * 1000;

/**
 * Resolves the original creation timestamp of a stored SSLCommerz checkout session
 * without relying on mutable `updatedAt` values.
 * Prefers `metadata.sessionCreatedAt` and falls back to immutable `createdAt`
 * for pre-existing legacy PENDING records.
 */
export function getPendingSessionCreatedAtMs(
  paymentDoc: Pick<PaymentDocument, "metadata" | "createdAt">,
): number | null {
  const rawSessionCreatedAt =
    paymentDoc.metadata && typeof paymentDoc.metadata["sessionCreatedAt"] === "string"
      ? paymentDoc.metadata["sessionCreatedAt"]
      : undefined;

  if (rawSessionCreatedAt) {
    const parsed = Date.parse(rawSessionCreatedAt);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
    return null;
  }

  if (paymentDoc.createdAt instanceof Date) {
    const ms = paymentDoc.createdAt.getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  return null;
}

export function isPendingSessionFresh(
  paymentDoc: Pick<PaymentDocument, "metadata" | "createdAt">,
  nowMs: number = Date.now(),
  ttlMs: number = PENDING_SESSION_TTL_MS,
): boolean {
  const createdAtMs = getPendingSessionCreatedAtMs(paymentDoc);
  if (createdAtMs === null) {
    return false;
  }
  const ageMs = nowMs - createdAtMs;
  return ageMs >= 0 && ageMs < ttlMs;
}

export async function resolveReusableSslcommerzSession(
  paymentDoc: PaymentDocument,
  isLive: boolean,
  validateUrl: (rawUrl: unknown, options?: { isLive?: boolean }) => string,
  expected: { amountMinorUnits: number; currency: string },
  nowMs: number = Date.now(),
): Promise<SslcommerzCheckoutResult | null> {
  const existingGatewayUrl =
    paymentDoc.metadata && typeof paymentDoc.metadata["gatewayUrl"] === "string"
      ? paymentDoc.metadata["gatewayUrl"]
      : undefined;

  if (
    paymentDoc.status !== "PENDING" ||
    !paymentDoc.providerReference ||
    !existingGatewayUrl
  ) {
    return null;
  }

  if (!isPendingSessionFresh(paymentDoc, nowMs)) {
    return null;
  }

  if (
    !Number.isSafeInteger(paymentDoc.amountMinorUnits) ||
    paymentDoc.amountMinorUnits <= 0 ||
    paymentDoc.amountMinorUnits !== expected.amountMinorUnits ||
    paymentDoc.currency.toUpperCase() !== expected.currency.toUpperCase()
  ) {
    return null;
  }

  try {
    const safeUrl = validateUrl(existingGatewayUrl, { isLive });
    return {
      payment: toSafePayment(paymentDoc),
      gatewayUrl: safeUrl,
      tranId: paymentDoc.providerReference,
    };
  } catch {
    return null;
  }
}

/**
 * Initiates a real SSLCommerz Sandbox/Live checkout session for an eligible
 * appointment owned by the authenticated patient. Fee and currency are always
 * read from the persisted Appointment record (never trusted from client input).
 *
 * Concurrency & idempotency strategy:
 * - A MongoDB partial unique index on `{ appointmentId, provider }` where
 *   `status` is `INITIATED` or `PENDING` guarantees at most one active gateway
 *   attempt per appointment across concurrent requests and server instances.
 * - Existing valid `PENDING` sessions are reused directly without creating a
 *   new Payment row or calling SSLCommerz again.
 * - Fresh `INITIATED` attempts (in-flight gateway calls) return 409
 *   `PAYMENT_INITIATION_IN_PROGRESS`; stale `INITIATED` attempts older than
 *   2 minutes (e.g. from a crashed process) are transitioned to `FAILED` so
 *   patients are never permanently locked out.
 * - Legitimate retries after `FAILED` or `CANCELLED` automatically succeed
 *   because those statuses fall outside the active partial unique index.
 */
export async function initiateSslcommerzCheckout(
  patientId: string,
  appointmentId: string,
  idempotencyKey?: string,
): Promise<SslcommerzCheckoutResult> {
  const {
    assertSslcommerzCurrency,
    generateSslcommerzTranId,
    getSslcommerzConfig,
    initiateSslcommerzSession,
    minorUnitsToMajorAmount,
    validateSslcommerzRedirectUrl,
  } = await import("../utils/sslcommerz.js");

  const config = getSslcommerzConfig();
  const appointment = await Appointment.findById(appointmentId);
  if (!appointment) {
    throw new AppError("Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
  }

  if (appointment.patientId.toString() !== patientId) {
    throw new AppError(
      "You do not have permission to pay for this appointment.",
      403,
      "FORBIDDEN",
    );
  }

  if (appointment.status !== "PENDING_PAYMENT") {
    throw new AppError(
      `Appointment in status "${appointment.status}" is not awaiting payment.`,
      409,
      "APPOINTMENT_NOT_PAYABLE",
    );
  }

  if (appointment.paymentStatus !== "UNPAID" && appointment.paymentStatus !== "FAILED") {
    throw new AppError(
      `Appointment payment status "${appointment.paymentStatus}" cannot be initiated again.`,
      409,
      "PAYMENT_NOT_INITIATABLE",
    );
  }

  // Validate currency and amount from persisted Appointment before creating any Payment record.
  const expectedCurrency = assertSslcommerzCurrency(appointment.currency);
  const expectedMajorAmount = minorUnitsToMajorAmount(appointment.feeMinorUnits);
  const expectedAmountMinorUnits = appointment.feeMinorUnits;
  const expectedTerms = {
    amountMinorUnits: expectedAmountMinorUnits,
    currency: expectedCurrency,
  };

  console.info("[CareSync][SSLCommerz] Preparing checkout for appointment", {
    appointmentId,
    feeMinorUnits: expectedAmountMinorUnits,
    total_amount: expectedMajorAmount,
    currency: expectedCurrency,
  });

  const normalizedKey =
    idempotencyKey && idempotencyKey.trim().length >= 8
      ? idempotencyKey.trim().slice(0, 200)
      : undefined;

  // If the caller supplied an explicit idempotency key and it already maps to a
  // valid session for this patient & appointment, reuse it before checking active attempts.
  if (normalizedKey) {
    const existingByKey = await Payment.findOne({ idempotencyKey: normalizedKey });
    if (existingByKey) {
      if (
        existingByKey.patientId.toString() !== patientId ||
        existingByKey.appointmentId.toString() !== appointmentId
      ) {
        throw new AppError(
          "Idempotency key has already been used for a different payment request.",
          409,
          "IDEMPOTENCY_KEY_CONFLICT",
        );
      }
      if (existingByKey.status === "PAID") {
        throw new AppError("This appointment has already been paid.", 409, "PAYMENT_ALREADY_PAID");
      }
      const reused = await resolveReusableSslcommerzSession(
        existingByKey,
        config.isLive,
        validateSslcommerzRedirectUrl,
        expectedTerms,
      );
      if (reused) {
        console.info("[CareSync][SSLCommerz] Reusing existing idempotent session", {
          appointmentId,
          tranId: reused.tranId,
          amountMinorUnits: reused.payment.amountMinorUnits,
          currency: reused.payment.currency,
        });
        return reused;
      }
    }
  }

  // Reuse any existing valid active SSLCommerz session for this appointment, or
  // safely unblock stale INITIATED records from crashed workers.
  const existingActive = await Payment.findOne({
    appointmentId: appointment._id,
    patientId: new Types.ObjectId(patientId),
    provider: "sslcommerz",
    status: { $in: [...PRE_PAID_PAYMENT_STATUSES] },
  }).sort({ createdAt: -1, _id: -1 });

  if (existingActive) {
    const reused = await resolveReusableSslcommerzSession(
      existingActive,
      config.isLive,
      validateSslcommerzRedirectUrl,
      expectedTerms,
    );
    if (reused) {
      console.info("[CareSync][SSLCommerz] Reusing active checkout session", {
        appointmentId,
        tranId: reused.tranId,
        amountMinorUnits: reused.payment.amountMinorUnits,
        currency: reused.payment.currency,
      });
      return reused;
    }

    if (existingActive.status === "INITIATED") {
      const staleCutoff = new Date(Date.now() - STALE_INITIATED_MS);
      if (existingActive.updatedAt >= staleCutoff) {
        throw new AppError(
          "A payment session is already being initialized for this appointment. Please try again in a moment.",
          409,
          "PAYMENT_INITIATION_IN_PROGRESS",
        );
      }
      await Payment.updateOne(
        {
          _id: existingActive._id,
          status: "INITIATED",
          updatedAt: { $lt: staleCutoff },
        },
        {
          $set: {
            status: "FAILED",
            failureReason: "Previous payment initiation timed out before reaching the gateway.",
          },
        },
      );
    } else if (existingActive.status === "PENDING") {
      const expired = !isPendingSessionFresh(existingActive);
      console.info("[CareSync][SSLCommerz] Replacing non-reusable PENDING session", {
        appointmentId,
        tranId: existingActive.providerReference ?? "none",
        expired,
      });
      await Payment.updateOne(
        { _id: existingActive._id, status: "PENDING" },
        {
          $set: {
            status: "FAILED",
            failureReason: expired
              ? "Previous checkout session expired before payment completion."
              : "Previous checkout session URL could not be reused.",
          },
        },
      );
    }
  }

  const effectiveKey = normalizedKey ?? `sslcz:${appointmentId}:${crypto.randomUUID()}`;

  let createdSafe: SafePayment;
  try {
    const initiated = await initiatePayment(
      patientId,
      { appointmentId, idempotencyKey: effectiveKey },
      "sslcommerz",
    );
    createdSafe = initiated.payment;
  } catch (error) {
    // Handle concurrent creation race caught by the active-attempt partial unique index.
    if (error instanceof AppError && error.code === "PAYMENT_CONFLICT") {
      const winner = await Payment.findOne({
        appointmentId: appointment._id,
        patientId: new Types.ObjectId(patientId),
        provider: "sslcommerz",
        status: { $in: [...PRE_PAID_PAYMENT_STATUSES, "PAID"] },
      }).sort({ createdAt: -1, _id: -1 });

      if (winner) {
        if (winner.status === "PAID") {
          throw new AppError(
            "This appointment has already been paid.",
            409,
            "PAYMENT_ALREADY_PAID",
          );
        }
        const reusedWinner = await resolveReusableSslcommerzSession(
          winner,
          config.isLive,
          validateSslcommerzRedirectUrl,
          expectedTerms,
        );
        if (reusedWinner) {
          return reusedWinner;
        }
      }

      throw new AppError(
        "A payment session is already being initialized for this appointment. Please try again in a moment.",
        409,
        "PAYMENT_INITIATION_IN_PROGRESS",
      );
    }
    throw error;
  }

  // If this idempotent payment already has a validated session URL stored, return it.
  const paymentDoc = await Payment.findById(createdSafe.id);
  if (!paymentDoc) {
    throw new AppError("Payment record not found after initiation.", 500, "PAYMENT_CREATE_ERROR");
  }

  if (paymentDoc.status === "PAID") {
    throw new AppError("This appointment has already been paid.", 409, "PAYMENT_ALREADY_PAID");
  }

  const reusedFromDoc = await resolveReusableSslcommerzSession(
    paymentDoc,
    config.isLive,
    validateSslcommerzRedirectUrl,
    expectedTerms,
  );
  if (reusedFromDoc) {
    return reusedFromDoc;
  }

  const tranId = paymentDoc.providerReference ?? generateSslcommerzTranId(createdSafe.id);

  paymentDoc.providerReference = tranId;
  await paymentDoc.save();

  try {
    const sessionResult = await initiateSslcommerzSession({
      tranId,
      amountMinorUnits: paymentDoc.amountMinorUnits,
      currency: paymentDoc.currency,
      productName: `CareSync Consultation (${appointment.date} ${appointment.startTime})`,
      customerName: appointment.patientName,
      customerEmail: appointment.patientEmail,
      customerPhone: appointment.patientPhone,
      config,
    });

    paymentDoc.status = "PENDING";
    paymentDoc.metadata = {
      ...(paymentDoc.metadata ?? {}),
      gatewayUrl: sessionResult.gatewayUrl,
      sessionCreatedAt: new Date().toISOString(),
      ...(sessionResult.sessionKey ? { sessionKey: sessionResult.sessionKey } : {}),
    };
    await paymentDoc.save();

    return {
      payment: toSafePayment(paymentDoc),
      gatewayUrl: sessionResult.gatewayUrl,
      tranId,
    };
  } catch (error) {
    // Mark failed safely so the patient can retry with a fresh attempt.
    paymentDoc.status = "FAILED";
    paymentDoc.failureReason =
      error instanceof Error ? error.message.slice(0, 300) : "Gateway initiation failed.";
    await paymentDoc.save();
    throw error;
  }
}

export interface SslcommerzCallbackPayload {
  tran_id?: unknown;
  val_id?: unknown;
  status?: unknown;
  error?: unknown;
}

/**
 * Verifies an SSLCommerz success or IPN notification directly against
 * SSLCommerz's official server-to-server Validation API before confirming payment.
 */
export async function processSslcommerzVerifiedCallback(
  payload: SslcommerzCallbackPayload,
): Promise<{ payment: SafePayment; tranId: string; verified: boolean }> {
  const { getSslcommerzConfig, validateSslcommerzTransaction } = await import(
    "../utils/sslcommerz.js"
  );

  const tranId = typeof payload.tran_id === "string" ? payload.tran_id.trim() : "";
  const valId = typeof payload.val_id === "string" ? payload.val_id.trim() : "";

  if (!tranId) {
    throw new AppError("Missing transaction reference (tran_id).", 400, "INVALID_TRAN_ID");
  }

  const payment = await Payment.findOne({ providerReference: tranId, provider: "sslcommerz" });
  if (!payment) {
    throw new AppError("Payment transaction not found.", 404, "PAYMENT_NOT_FOUND");
  }

  // Idempotent return if this exact transaction was already verified & settled.
  if (payment.status === "PAID") {
    return { payment: toSafePayment(payment), tranId, verified: true };
  }

  if (!valId) {
    throw new AppError(
      "Missing SSLCommerz validation ID (val_id).",
      400,
      "INVALID_VAL_ID",
    );
  }

  const config = getSslcommerzConfig();
  const validation = await validateSslcommerzTransaction(valId, config);

  if (validation.tranId !== tranId) {
    throw new AppError(
      "Transaction reference mismatch during verification.",
      409,
      "PAYMENT_TRAN_ID_MISMATCH",
    );
  }

  if (validation.status !== "VALID" && validation.status !== "VALIDATED") {
    await recordFailedPayment(
      (payment._id as Types.ObjectId).toString(),
      `sslcz-invalid:${valId}`,
      `SSLCommerz validation returned status "${validation.status || "UNKNOWN"}".`,
    );
    throw new AppError(
      "Payment was not validated by SSLCommerz.",
      409,
      "PAYMENT_NOT_VALIDATED",
    );
  }

  const { payment: settled } = await applyVerifiedPaymentEvidence(
    (payment._id as Types.ObjectId).toString(),
    {
      providerEventId: validation.valId,
      amountMinorUnits: validation.amountMinorUnits,
      currency: validation.currency as PaymentDocument["currency"],
      verifiedAt: new Date(),
    },
  );

  // Store allow-listed, non-sensitive verification details.
  await Payment.updateOne(
    { _id: payment._id },
    {
      $set: {
        "metadata.bankTranId": validation.bankTranId,
        "metadata.cardType": validation.cardType,
        "metadata.tranDate": validation.tranDate,
        "metadata.validationStatus": validation.status,
      },
    },
  );

  return { payment: settled, tranId, verified: true };
}

export async function processSslcommerzFailureCallback(
  payload: SslcommerzCallbackPayload,
): Promise<{ tranId: string }> {
  const tranId = typeof payload.tran_id === "string" ? payload.tran_id.trim() : "";
  if (!tranId) {
    return { tranId: "" };
  }

  const payment = await Payment.findOne({ providerReference: tranId, provider: "sslcommerz" });
  if (!payment) {
    return { tranId };
  }

  if (payment.status === "PAID" || payment.status === "REFUNDED" || payment.status === "FAILED") {
    return { tranId };
  }

  const reason =
    typeof payload.error === "string" && payload.error.trim().length > 0
      ? payload.error.trim()
      : "Payment failed at SSLCommerz gateway.";

  await recordFailedPayment(
    (payment._id as Types.ObjectId).toString(),
    `sslcz-fail:${tranId}`,
    reason,
  );
  return { tranId };
}

export async function processSslcommerzCancelCallback(
  payload: SslcommerzCallbackPayload,
): Promise<{ tranId: string }> {
  const tranId = typeof payload.tran_id === "string" ? payload.tran_id.trim() : "";
  if (!tranId) {
    return { tranId: "" };
  }

  const payment = await Payment.findOne({ providerReference: tranId, provider: "sslcommerz" });
  if (!payment) {
    return { tranId };
  }

  if (payment.status === "PAID" || payment.status === "REFUNDED" || payment.status === "CANCELLED") {
    return { tranId };
  }

  await recordCancelledPayment(
    (payment._id as Types.ObjectId).toString(),
    `sslcz-cancel:${tranId}`,
    "Payment was cancelled at SSLCommerz gateway.",
  );
  return { tranId };
}

/**
 * Fetches authoritative verified payment status for the owning patient.
 * Never trusts URL query params on the frontend.
 */
export async function getPatientPaymentByTranId(
  patientId: string,
  tranId: string,
): Promise<{ payment: SafePayment; appointmentStatus?: string; appointmentPaymentStatus?: string }> {
  const trimmedTranId = tranId.trim();
  if (!trimmedTranId) {
    throw new AppError("Transaction ID is required.", 400, "INVALID_TRAN_ID");
  }

  const payment = await Payment.findOne({ providerReference: trimmedTranId });
  if (!payment) {
    throw new AppError("Payment transaction not found.", 404, "PAYMENT_NOT_FOUND");
  }

  if (payment.patientId.toString() !== patientId) {
    throw new AppError(
      "You do not have permission to view this payment transaction.",
      403,
      "FORBIDDEN",
    );
  }

  const appointment = await Appointment.findById(payment.appointmentId).select(
    "status paymentStatus",
  );

  return {
    payment: toSafePayment(payment),
    ...(appointment
      ? {
          appointmentStatus: appointment.status,
          appointmentPaymentStatus: appointment.paymentStatus,
        }
      : {}),
  };
}

export interface PaymentReceiptFeeLine {
  label: string;
  amountMinorUnits: number;
  amount: number;
}

export interface PaymentReceiptData {
  receiptNumber: string;
  paymentId: string;
  transactionId: string;
  provider: string;
  status: "PAID";
  currency: string;
  amountMinorUnits: number;
  amount: number;
  paidAt: string;
  createdAt: string;
  reconciliationStatus: string;
  patient: {
    name: string;
  };
  doctor: {
    name: string;
    designation?: string;
  };
  appointment: {
    id: string;
    date: string;
    startTime: string;
    endTime: string;
    timezone: string;
    consultationMode: string;
    consultationModes: string[];
    status: string;
  };
  feeBreakdown: PaymentReceiptFeeLine[];
}

const CONSULTATION_MODE_LABELS: Readonly<Record<string, string>> = {
  video: "Video Consultation Fee",
  "in-person": "In-Person Consultation Fee",
};

export function assertPaymentReceiptEligible(
  payment: Pick<PaymentDocument, "patientId" | "status">,
  patientId: string,
): void {
  if (payment.patientId.toString() !== patientId) {
    throw new AppError(
      "You do not have permission to download this payment receipt.",
      403,
      "FORBIDDEN",
    );
  }

  if (payment.status !== "PAID") {
    throw new AppError(
      "Receipts are only available for verified PAID payments.",
      409,
      "RECEIPT_NOT_AVAILABLE",
    );
  }
}

export function buildReceiptFeeBreakdown(
  amountMinorUnits: number,
  consultationModes: readonly string[],
): PaymentReceiptFeeLine[] {
  const uniqueModes = Array.from(
    new Set(consultationModes.filter((mode) => mode === "video" || mode === "in-person")),
  );

  if (uniqueModes.length > 0) {
    const lines: PaymentReceiptFeeLine[] = uniqueModes.map((mode) => {
      const modeAmountMinor = CONSULTATION_MODE_FEE_MINOR_UNITS[mode];
      return {
        label: CONSULTATION_MODE_LABELS[mode] ?? "Consultation Fee",
        amountMinorUnits: modeAmountMinor,
        amount: modeAmountMinor / 100,
      };
    });
    const sumMinor = lines.reduce((sum, line) => sum + line.amountMinorUnits, 0);
    if (sumMinor === amountMinorUnits) {
      return lines;
    }
  }

  return [
    {
      label: "Consultation Fee",
      amountMinorUnits,
      amount: amountMinorUnits / 100,
    },
  ];
}

export function buildReceiptNumber(paymentId: string, transactionId: string): string {
  const rawSource = transactionId.trim() || paymentId.trim();
  const normalized = rawSource.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const suffix = normalized.length > 10 ? normalized.slice(-10) : normalized;
  return `CS-RCPT-${suffix || paymentId.slice(-8).toUpperCase()}`;
}

/**
 * Returns authoritative receipt data for a verified PAID payment belonging
 * to the authenticated patient. Never exposes draft/private doctor fields or
 * another patient's payment details.
 */
export async function getPatientPaymentReceipt(
  patientId: string,
  paymentId: string,
): Promise<PaymentReceiptData> {
  const trimmedPaymentId = paymentId.trim();
  if (!Types.ObjectId.isValid(trimmedPaymentId)) {
    throw new AppError("Invalid payment ID.", 400, "INVALID_PAYMENT_ID");
  }

  const payment = await Payment.findById(trimmedPaymentId);
  if (!payment) {
    throw new AppError("Payment transaction not found.", 404, "PAYMENT_NOT_FOUND");
  }

  assertPaymentReceiptEligible(payment, patientId);

  const [appointment, patientUser] = await Promise.all([
    Appointment.findById(payment.appointmentId).select(
      "date startTime endTime timezone consultationMode consultationModes status patientName operatorId",
    ),
    User.findById(payment.patientId).select("name"),
  ]);

  const doctorOperatorId = payment.operatorId ?? appointment?.operatorId;
  const [doctorUser, doctorProfile] = doctorOperatorId
    ? await Promise.all([
        User.findById(doctorOperatorId).select("name"),
        DoctorProfessionalProfile.findOne({
          operatorId: doctorOperatorId,
          verificationStatus: "APPROVED",
        }).select("approvedSnapshot.designation"),
      ])
    : [null, null];

  const resolvedModes: string[] = Array.isArray(appointment?.consultationModes)
    ? appointment.consultationModes
    : appointment?.consultationMode
      ? [appointment.consultationMode]
      : [];

  const canonicalModes = Array.from(
    new Set(resolvedModes.filter((mode) => mode.trim().length > 0)),
  );
  const primaryMode = appointment?.consultationMode ?? canonicalModes[0] ?? "in-person";

  const resolvedPaymentId = (payment._id as Types.ObjectId).toString();
  const transactionId = payment.providerReference ?? resolvedPaymentId;
  const designation = doctorProfile?.approvedSnapshot?.designation?.trim() || undefined;
  const paidAtDate = payment.verifiedAt ?? payment.updatedAt ?? payment.createdAt;
  const createdAtDate = payment.createdAt ?? paidAtDate;

  return {
    receiptNumber: buildReceiptNumber(resolvedPaymentId, transactionId),
    paymentId: resolvedPaymentId,
    transactionId,
    provider: payment.provider,
    status: "PAID",
    currency: payment.currency,
    amountMinorUnits: payment.amountMinorUnits,
    amount: payment.amountMinorUnits / 100,
    paidAt: paidAtDate.toISOString(),
    createdAt: createdAtDate.toISOString(),
    reconciliationStatus: payment.reconciliationStatus,
    patient: {
      name: appointment?.patientName?.trim() || patientUser?.name?.trim() || "Patient",
    },
    doctor: {
      name: doctorUser?.name?.trim() || "Specialist",
      ...(designation ? { designation } : {}),
    },
    appointment: {
      id: payment.appointmentId.toString(),
      date: appointment?.date ?? "",
      startTime: appointment?.startTime ?? "",
      endTime: appointment?.endTime ?? "",
      timezone: appointment?.timezone ?? "Asia/Dhaka",
      consultationMode: primaryMode,
      consultationModes: canonicalModes,
      status: appointment?.status ?? "CONFIRMED",
    },
    feeBreakdown: buildReceiptFeeBreakdown(payment.amountMinorUnits, canonicalModes),
  };
}
