import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACTIVE_APPOINTMENT_STATUSES,
  PAYMENT_SAFE_PENDING_STATUSES,
  buildPendingPaymentExpiryFilter,
  canTransitionAppointmentStatus,
  getRequiredSourceStatusForTransition,
  isPendingPaymentOnly,
} from "../src/utils/appointmentLifecycle";

test("only unpaid/failed pending appointments are cancellation-safe", () => {
  assert.equal(isPendingPaymentOnly("PENDING_PAYMENT", "UNPAID"), true);
  assert.equal(isPendingPaymentOnly("PENDING_PAYMENT", "FAILED"), true);
  for (const paymentStatus of ["PAID", "PENDING", "REFUNDED"]) {
    assert.equal(isPendingPaymentOnly("PENDING_PAYMENT", paymentStatus), false);
  }
  for (const status of ["CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "EXPIRED"]) {
    assert.equal(isPendingPaymentOnly(status, "UNPAID"), false);
  }
});

test("expiry filter cannot match an appointment with a verified payment transition", () => {
  const filter = buildPendingPaymentExpiryFilter({
    reservationExpiresAt: { $lte: new Date("2026-01-01T00:00:00.000Z") },
  }) as {
    status: string;
    paymentStatus: { $in: string[] };
    reservationExpiresAt: { $lte: Date };
  };

  assert.equal(filter.status, "PENDING_PAYMENT");
  assert.deepEqual(filter.paymentStatus.$in, [...PAYMENT_SAFE_PENDING_STATUSES]);
  assert.ok(!filter.paymentStatus.$in.includes("PAID"));
  assert.ok(!filter.paymentStatus.$in.includes("PENDING"));
  assert.ok(!filter.paymentStatus.$in.includes("REFUNDED"));
});

test("active statuses keep confirmed/in-progress/completed slots reserved", () => {
  assert.deepEqual([...ACTIVE_APPOINTMENT_STATUSES], [
    "PENDING_PAYMENT",
    "CONFIRMED",
    "IN_PROGRESS",
    "COMPLETED",
  ]);
  assert.ok(!ACTIVE_APPOINTMENT_STATUSES.includes("CANCELLED"));
  assert.ok(!ACTIVE_APPOINTMENT_STATUSES.includes("EXPIRED"));
});

test("allows only forward CONFIRMED(PAID) -> IN_PROGRESS -> COMPLETED transitions", () => {
  assert.equal(getRequiredSourceStatusForTransition("IN_PROGRESS"), "CONFIRMED");
  assert.equal(getRequiredSourceStatusForTransition("COMPLETED"), "IN_PROGRESS");

  assert.deepEqual(canTransitionAppointmentStatus("CONFIRMED", "IN_PROGRESS", "PAID"), {
    allowed: true,
  });
  assert.deepEqual(canTransitionAppointmentStatus("IN_PROGRESS", "COMPLETED", "PAID"), {
    allowed: true,
  });
});

test("blocks unpaid start, duplicate, skipped, and terminal transitions", () => {
  for (const paymentStatus of ["UNPAID", "PENDING", "FAILED", "REFUNDED"] as const) {
    const unpaidStart = canTransitionAppointmentStatus(
      "CONFIRMED",
      "IN_PROGRESS",
      paymentStatus,
    );
    assert.equal(unpaidStart.allowed, false);
    assert.equal(unpaidStart.code, "APPOINTMENT_NOT_PAID");
  }

  const dupInProgress = canTransitionAppointmentStatus("IN_PROGRESS", "IN_PROGRESS", "PAID");
  assert.equal(dupInProgress.allowed, false);
  assert.equal(dupInProgress.code, "DUPLICATE_STATUS_TRANSITION");

  const dupCompleted = canTransitionAppointmentStatus("COMPLETED", "COMPLETED", "PAID");
  assert.equal(dupCompleted.allowed, false);
  assert.equal(dupCompleted.code, "DUPLICATE_STATUS_TRANSITION");

  for (const sourceStatus of ["PENDING_PAYMENT", "CONFIRMED", "CANCELLED", "EXPIRED"] as const) {
    const skipToComplete = canTransitionAppointmentStatus(sourceStatus, "COMPLETED", "PAID");
    assert.equal(skipToComplete.allowed, false);
    assert.equal(skipToComplete.code, "INVALID_APPOINTMENT_TRANSITION");
  }

  for (const sourceStatus of ["PENDING_PAYMENT", "COMPLETED", "CANCELLED", "EXPIRED"] as const) {
    const invalidStart = canTransitionAppointmentStatus(sourceStatus, "IN_PROGRESS", "PAID");
    assert.equal(invalidStart.allowed, false);
    assert.equal(invalidStart.code, "INVALID_APPOINTMENT_TRANSITION");
  }
});
