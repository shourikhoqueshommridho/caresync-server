import type { AppointmentStatus, PaymentStatus } from "../types/booking";
import type { AuthenticatedUser } from "../types/auth";

export interface AppointmentOwnership {
  patientId: { toString(): string };
  operatorId: { toString(): string };
  status?: AppointmentStatus;
  paymentStatus?: PaymentStatus;
}

/**
 * Single source of truth for appointment-detail visibility.
 *
 * - patients may only read appointments they own;
 * - operators may only read appointments assigned to them, and only when their
 *   operator account is approved;
 * - admins may read any appointment.
 *
 * `authenticate` has already verified the account is active; this function only
 * decides per-resource ownership. Kept pure so the rules can be unit tested
 * without a database.
 */
export function canUserViewAppointment(
  appointment: AppointmentOwnership,
  requester: AuthenticatedUser,
): boolean {
  if (requester.role === "ADMIN") {
    return true;
  }

  if (requester.role === "PATIENT") {
    return appointment.patientId.toString() === requester.id;
  }

  if (requester.role === "OPERATOR") {
    return (
      requester.operatorApprovalStatus === "APPROVED" &&
      appointment.operatorId.toString() === requester.id
    );
  }

  return false;
}

/**
 * Single source of truth for who may advance an appointment through
 * CONFIRMED -> IN_PROGRESS -> COMPLETED.
 *
 * - admins may transition any eligible appointment;
 * - operators may transition only appointments assigned to them, and only when
 *   their operator account is approved;
 * - patients may never transition appointment consultation status.
 */
export function canUserTransitionAppointment(
  appointment: AppointmentOwnership,
  requester: AuthenticatedUser,
): boolean {
  if (requester.role === "ADMIN") {
    return true;
  }

  if (requester.role === "OPERATOR") {
    return (
      requester.operatorApprovalStatus === "APPROVED" &&
      appointment.operatorId.toString() === requester.id
    );
  }

  return false;
}
