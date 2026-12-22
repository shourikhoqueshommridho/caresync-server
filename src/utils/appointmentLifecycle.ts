import type {
  AppointmentStatus,
  PaymentStatus,
  TransitionableAppointmentStatus,
} from "../types/booking";

/**
 * Statuses that still occupy a slot. CANCELLED and EXPIRED appointments never
 * block a slot from being rebooked.
 */
export const ACTIVE_APPOINTMENT_STATUSES: readonly AppointmentStatus[] = [
  "PENDING_PAYMENT",
  "CONFIRMED",
  "IN_PROGRESS",
  "COMPLETED",
];

/**
 * Only these payment states may be cancelled or expired by the *pending*
 * lifecycle paths. A payment that is PENDING (in flight), PAID, or REFUNDED must
 * never be cancelled/expired by reservation cleanup or the patient cancel
 * endpoint.
 */
export const PAYMENT_SAFE_PENDING_STATUSES: readonly PaymentStatus[] = [
  "UNPAID",
  "FAILED",
];

/**
 * Strict forward-only operator/admin consultation progression map.
 * Backwards, duplicate, and arbitrary jumps are rejected.
 */
export const ALLOWED_APPOINTMENT_TRANSITIONS: Readonly<
  Record<AppointmentStatus, readonly TransitionableAppointmentStatus[]>
> = {
  PENDING_PAYMENT: [],
  CONFIRMED: ["IN_PROGRESS"],
  IN_PROGRESS: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
  EXPIRED: [],
};

export interface AppointmentTransitionCheck {
  allowed: boolean;
  code?:
    | "DUPLICATE_STATUS_TRANSITION"
    | "INVALID_APPOINTMENT_TRANSITION"
    | "APPOINTMENT_NOT_PAID";
  reason?: string;
}

export function getRequiredSourceStatusForTransition(
  nextStatus: TransitionableAppointmentStatus,
): AppointmentStatus {
  if (nextStatus === "IN_PROGRESS") {
    return "CONFIRMED";
  }
  return "IN_PROGRESS";
}

export function canTransitionAppointmentStatus(
  currentStatus: AppointmentStatus,
  nextStatus: TransitionableAppointmentStatus,
  paymentStatus: PaymentStatus,
): AppointmentTransitionCheck {
  if (currentStatus === nextStatus) {
    return {
      allowed: false,
      code: "DUPLICATE_STATUS_TRANSITION",
      reason: `Appointment is already in status "${currentStatus}".`,
    };
  }

  const allowedTargets = ALLOWED_APPOINTMENT_TRANSITIONS[currentStatus];
  if (!allowedTargets.includes(nextStatus)) {
    return {
      allowed: false,
      code: "INVALID_APPOINTMENT_TRANSITION",
      reason: `Appointment cannot transition from "${currentStatus}" to "${nextStatus}".`,
    };
  }

  if (currentStatus === "CONFIRMED" && nextStatus === "IN_PROGRESS" && paymentStatus !== "PAID") {
    return {
      allowed: false,
      code: "APPOINTMENT_NOT_PAID",
      reason: "Appointment payment must be verified as PAID before starting the consultation.",
    };
  }

  return { allowed: true };
}

export function isPendingPaymentOnly(
  status: AppointmentStatus | string,
  paymentStatus: PaymentStatus | string,
): boolean {
  return (
    status === "PENDING_PAYMENT" &&
    (PAYMENT_SAFE_PENDING_STATUSES as readonly string[]).includes(paymentStatus)
  );
}

/**
 * Shared MongoDB filter used by every code path that expires a pending
 * reservation. Keeping it in one place prevents a future call site from
 * accidentally expiring an appointment after a verified payment transition.
 */
export function buildPendingPaymentExpiryFilter(
  base: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...base,
    status: "PENDING_PAYMENT",
    paymentStatus: { $in: [...PAYMENT_SAFE_PENDING_STATUSES] },
  };
}
