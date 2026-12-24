import crypto from "node:crypto";
import { Types } from "mongoose";
import { env } from "../config/env";
import { Appointment, toSafeAppointment } from "../models/Appointment";
import { Slot } from "../models/Slot";
import { User, normalizeUserRole } from "../models/User";
import type { AuthenticatedUser } from "../types/auth";
import type {
  AppointmentListQuery,
  AppointmentListResponseData,
  AppointmentResponseData,
  CreateAppointmentInput,
  TransitionableAppointmentStatus,
} from "../types/booking";
import { AppError } from "../utils/appError";
import {
  canUserTransitionAppointment,
  canUserViewAppointment,
} from "../utils/appointmentAuthorization";
import {
  ACTIVE_APPOINTMENT_STATUSES,
  PAYMENT_SAFE_PENDING_STATUSES,
  canTransitionAppointmentStatus,
  getRequiredSourceStatusForTransition,
  isPendingPaymentOnly,
} from "../utils/appointmentLifecycle";
import { calculateConsultationFeeFromModes } from "../utils/consultationPricing";
import { releaseExpiredReservationsForSlot } from "./reservationCleanupService";

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

async function releaseOwnedReservation(
  slotId: Types.ObjectId,
  reservationToken: string,
): Promise<void> {
  // Never free a slot that currently has an active appointment (for example, a
  // payment transition that confirmed the booking while cancellation ran).
  const activeAppointment = await Appointment.exists({
    slotId,
    status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
  });
  if (activeAppointment) {
    return;
  }

  await Slot.updateOne(
    {
      _id: slotId,
      status: "RESERVED",
      reservationToken,
    },
    {
      $set: { status: "AVAILABLE" },
      $unset: {
        reservationToken: 1,
        reservedAt: 1,
        reservationExpiresAt: 1,
      },
    },
  );
}

export async function createAppointment(
  patientId: string,
  input: CreateAppointmentInput,
): Promise<AppointmentResponseData> {
  // Verify target operator exists, is active, and is APPROVED in MongoDB.
  const operator = await User.findById(input.operatorId).select(
    "role isActive operatorApprovalStatus",
  );

  if (!operator || normalizeUserRole(operator.role) !== "OPERATOR") {
    throw new AppError(
      "The requested doctor/operator account was not found.",
      404,
      "OPERATOR_NOT_FOUND",
    );
  }

  if (!operator.isActive) {
    throw new AppError(
      "The requested doctor/operator account is inactive.",
      400,
      "OPERATOR_INACTIVE",
    );
  }

  if (operator.operatorApprovalStatus !== "APPROVED") {
    throw new AppError(
      "The requested doctor/operator is not approved for bookings.",
      400,
      "OPERATOR_NOT_APPROVED",
    );
  }

  const now = new Date();

  // Lazily recover any expired PENDING_PAYMENT or crashed reservation for this slot.
  await releaseExpiredReservationsForSlot(input.slotId, now);

  const reservationToken = crypto.randomBytes(32).toString("hex");
  const reservationExpiresAt = new Date(
    now.getTime() + env.reservationTtlMinutes * 60_000,
  );

  // Authoritatively derive and validate mode-based BDT pricing server-side.
  // Client-supplied fee/amount/currency fields are never trusted.
  const requestedModes = input.consultationModes ?? [input.consultationMode];
  const pricing = calculateConsultationFeeFromModes(requestedModes);
  const primaryMode = pricing.consultationModes[0]!;

  // Atomically reserve the slot only if it is AVAILABLE, BDT-denominated, in the future, and supports all selected modes.
  const reservedSlot = await Slot.findOneAndUpdate(
    {
      _id: input.slotId,
      operatorId: input.operatorId,
      date: input.date,
      startTime: input.startTime,
      consultationModes: { $all: pricing.consultationModes },
      currency: "BDT",
      status: "AVAILABLE",
      startAt: { $gt: now },
    },
    {
      $set: {
        status: "RESERVED",
        reservationToken,
        reservedAt: now,
        reservationExpiresAt,
      },
    },
    {
      returnDocument: "after",
    },
  );

  if (!reservedSlot) {
    const existingSlot = await Slot.findById(input.slotId);
    if (!existingSlot) {
      throw new AppError("Requested slot was not found.", 404, "SLOT_NOT_FOUND");
    }

    if (existingSlot.operatorId.toString() !== input.operatorId) {
      throw new AppError(
        "The selected slot does not belong to the requested doctor/operator.",
        400,
        "SLOT_OPERATOR_MISMATCH",
      );
    }

    if (existingSlot.date !== input.date || existingSlot.startTime !== input.startTime) {
      throw new AppError(
        "The selected slot does not match the requested date or time.",
        400,
        "SLOT_TIME_MISMATCH",
      );
    }

    if (
      !pricing.consultationModes.every((mode) =>
        existingSlot.consultationModes.includes(mode),
      )
    ) {
      throw new AppError(
        "One or more selected consultation modes are not supported for this slot.",
        400,
        "CONSULTATION_MODE_UNAVAILABLE",
      );
    }

    if (existingSlot.currency.toUpperCase() !== "BDT") {
      throw new AppError(
        `This slot uses ${existingSlot.currency.toUpperCase()} and cannot be booked for SSLCommerz checkout. Please rebook using a BDT slot.`,
        400,
        "UNSUPPORTED_SLOT_CURRENCY",
      );
    }

    if (existingSlot.startAt.getTime() <= now.getTime()) {
      throw new AppError(
        "Cannot book an appointment for a past time slot.",
        400,
        "PAST_SLOT_NOT_ALLOWED",
      );
    }

    throw new AppError(
      "This time slot is no longer available.",
      409,
      "SLOT_UNAVAILABLE",
    );
  }

  try {
    // Appointment starts in PENDING_PAYMENT with UNPAID paymentStatus.
    // Price and BDT currency are calculated authoritatively from the selected consultation mode(s).
    // Timezone and UTC timestamps always come from the DB slot.
    const appointment = await Appointment.create({
      patientId: new Types.ObjectId(patientId),
      operatorId: reservedSlot.operatorId,
      slotId: reservedSlot._id as Types.ObjectId,
      consultationMode: primaryMode,
      consultationModes: pricing.consultationModes,
      date: reservedSlot.date,
      startTime: reservedSlot.startTime,
      endTime: reservedSlot.endTime,
      timezone: reservedSlot.timezone,
      startAt: reservedSlot.startAt,
      endAt: reservedSlot.endAt,
      patientName: input.patientName,
      patientEmail: input.patientEmail,
      patientPhone: input.patientPhone,
      reason: input.reason,
      fee: pricing.fee,
      feeMinorUnits: pricing.feeMinorUnits,
      currency: pricing.currency,
      status: "PENDING_PAYMENT",
      paymentStatus: "UNPAID",
      reservationToken,
      reservationExpiresAt,
    });

    return { appointment: toSafeAppointment(appointment) };
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      // Never release a slot on 11000 if another active appointment already owns it.
      const existingActive = await Appointment.findOne({
        slotId: reservedSlot._id,
        status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
      }).select("+reservationToken");

      if (!existingActive || existingActive.reservationToken === reservationToken) {
        await releaseOwnedReservation(
          reservedSlot._id as Types.ObjectId,
          reservationToken,
        );
      }

      throw new AppError(
        "This time slot has already been booked.",
        409,
        "SLOT_ALREADY_BOOKED",
      );
    }

    // For non-duplicate errors, only release the slot if our token still owns it.
    await releaseOwnedReservation(
      reservedSlot._id as Types.ObjectId,
      reservationToken,
    );
    throw error;
  }
}

export async function cancelPatientAppointment(
  patientId: string,
  appointmentId: string,
): Promise<AppointmentResponseData> {
  // Atomically cancel only if this patient owns it AND payment is still in a
  // safe pre-payment state. A verified payment transition (PAID/PENDING/REFUNDED)
  // can never be undone through the pending-payment cancellation path.
  const cancelled = await Appointment.findOneAndUpdate(
    {
      _id: appointmentId,
      patientId: new Types.ObjectId(patientId),
      status: "PENDING_PAYMENT",
      paymentStatus: { $in: [...PAYMENT_SAFE_PENDING_STATUSES] },
    },
    {
      $set: { status: "CANCELLED" },
    },
    {
      returnDocument: "after",
    },
  ).select("+reservationToken");

  if (cancelled) {
    // Re-check the terminal state immediately before freeing the slot. If a
    // concurrent payment transition confirmed the appointment, the slot stays
    // reserved and no inconsistent release occurs.
    const stillCancelled = await Appointment.exists({
      _id: cancelled._id,
      status: "CANCELLED",
    });
    if (stillCancelled && cancelled.reservationToken) {
      await releaseOwnedReservation(cancelled.slotId, cancelled.reservationToken);
    }
    return { appointment: toSafeAppointment(cancelled) };
  }

  const existing = await Appointment.findById(appointmentId).select(
    "patientId status paymentStatus",
  );
  if (!existing) {
    throw new AppError("Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
  }

  if (existing.patientId.toString() !== patientId) {
    throw new AppError(
      "You do not have permission to cancel this appointment.",
      403,
      "FORBIDDEN",
    );
  }

  if (
    existing.status === "PENDING_PAYMENT" &&
    !isPendingPaymentOnly(existing.status, existing.paymentStatus)
  ) {
    throw new AppError(
      "A payment has been initiated or completed for this appointment. It cannot be cancelled here.",
      409,
      "PAYMENT_TRANSITION_IN_PROGRESS",
    );
  }

  throw new AppError(
    `Appointment in status "${existing.status}" cannot be cancelled via this endpoint.`,
    409,
    "APPOINTMENT_NOT_CANCELLABLE",
  );
}

export async function listPatientAppointments(
  patientId: string,
  query: AppointmentListQuery,
): Promise<AppointmentListResponseData> {
  const filter: Record<string, unknown> = {
    patientId: new Types.ObjectId(patientId),
  };

  if (query.status !== undefined) {
    filter["status"] = query.status;
  }
  if (query.date !== undefined) {
    filter["date"] = query.date;
  }

  const skip = (query.page - 1) * query.limit;
  const [appointments, total] = await Promise.all([
    Appointment.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit),
    Appointment.countDocuments(filter),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    appointments: appointments.map(toSafeAppointment),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasNextPage: totalPages > 0 && query.page < totalPages,
      hasPrevPage: query.page > 1 && totalPages > 0,
    },
  };
}

export async function listOperatorAppointments(
  operatorId: string,
  query: AppointmentListQuery,
): Promise<AppointmentListResponseData> {
  const filter: Record<string, unknown> = {
    operatorId: new Types.ObjectId(operatorId),
  };

  if (query.status !== undefined) {
    filter["status"] = query.status;
  }
  if (query.date !== undefined) {
    filter["date"] = query.date;
  }

  const skip = (query.page - 1) * query.limit;
  const [appointments, total] = await Promise.all([
    Appointment.find(filter)
      .sort({ startAt: 1, _id: 1 })
      .skip(skip)
      .limit(query.limit),
    Appointment.countDocuments(filter),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    appointments: appointments.map(toSafeAppointment),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasNextPage: totalPages > 0 && query.page < totalPages,
      hasPrevPage: query.page > 1 && totalPages > 0,
    },
  };
}

export async function getAppointmentByIdForUser(
  appointmentId: string,
  requester: AuthenticatedUser,
): Promise<AppointmentResponseData> {
  const appointment = await Appointment.findById(appointmentId);
  if (!appointment) {
    throw new AppError("Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
  }

  if (!canUserViewAppointment(appointment, requester)) {
    throw new AppError(
      "You do not have permission to view this appointment.",
      403,
      "FORBIDDEN",
    );
  }

  return { appointment: toSafeAppointment(appointment) };
}

/**
 * Advances an appointment through the strict consultation lifecycle:
 * CONFIRMED (with paymentStatus === "PAID") -> IN_PROGRESS -> COMPLETED.
 *
 * - Only the assigned, approved OPERATOR or an authorized ADMIN may transition.
 * - Patients and unapproved or unrelated operators are rejected.
 * - Atomic conditional update prevents concurrent duplicate or invalid jumps.
 * - Slot status stays BOOKED after completion.
 */
export async function transitionAppointmentStatus(
  appointmentId: string,
  requester: AuthenticatedUser,
  nextStatus: TransitionableAppointmentStatus,
): Promise<AppointmentResponseData> {
  if (requester.role === "PATIENT") {
    throw new AppError(
      "Patients cannot change appointment consultation status.",
      403,
      "FORBIDDEN",
    );
  }

  if (
    requester.role === "OPERATOR" &&
    requester.operatorApprovalStatus !== "APPROVED"
  ) {
    throw new AppError(
      "Your operator account is pending admin verification or has been rejected.",
      403,
      "OPERATOR_NOT_APPROVED",
    );
  }

  const requiredSourceStatus = getRequiredSourceStatusForTransition(nextStatus);
  const filter: Record<string, unknown> = {
    _id: appointmentId,
    status: requiredSourceStatus,
  };

  if (nextStatus === "IN_PROGRESS") {
    filter["paymentStatus"] = "PAID";
  }

  if (requester.role === "OPERATOR") {
    filter["operatorId"] = new Types.ObjectId(requester.id);
  }

  const updated = await Appointment.findOneAndUpdate(
    filter,
    {
      $set: { status: nextStatus },
    },
    {
      returnDocument: "after",
      runValidators: true,
    },
  );

  if (updated) {
    return { appointment: toSafeAppointment(updated) };
  }

  const existing = await Appointment.findById(appointmentId).select(
    "patientId operatorId status paymentStatus",
  );
  if (!existing) {
    throw new AppError("Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
  }

  if (!canUserTransitionAppointment(existing, requester)) {
    throw new AppError(
      "You do not have permission to update this appointment.",
      403,
      "FORBIDDEN",
    );
  }

  const check = canTransitionAppointmentStatus(
    existing.status,
    nextStatus,
    existing.paymentStatus,
  );
  throw new AppError(
    check.reason ??
      `Appointment in status "${existing.status}" cannot transition to "${nextStatus}".`,
    409,
    check.code ?? "INVALID_APPOINTMENT_TRANSITION",
  );
}
