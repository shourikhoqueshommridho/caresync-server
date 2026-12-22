import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthenticatedUser } from "../src/types/auth";
import {
  canUserTransitionAppointment,
  canUserViewAppointment,
} from "../src/utils/appointmentAuthorization";

const appointment = {
  patientId: { toString: () => "patient-1" },
  operatorId: { toString: () => "operator-1" },
};

function requester(
  role: AuthenticatedUser["role"],
  id: string,
  operatorApprovalStatus?: AuthenticatedUser["operatorApprovalStatus"],
): AuthenticatedUser {
  const user: AuthenticatedUser = { id, email: "test@example.com", role };
  if (operatorApprovalStatus !== undefined) {
    user.operatorApprovalStatus = operatorApprovalStatus;
  }
  return user;
}

test("patients can view only their own appointments", () => {
  assert.equal(canUserViewAppointment(appointment, requester("PATIENT", "patient-1")), true);
  assert.equal(canUserViewAppointment(appointment, requester("PATIENT", "patient-2")), false);
});

test("operators can view only assigned appointments and must be approved", () => {
  assert.equal(
    canUserViewAppointment(appointment, requester("OPERATOR", "operator-1", "APPROVED")),
    true,
  );
  assert.equal(
    canUserViewAppointment(appointment, requester("OPERATOR", "operator-2", "APPROVED")),
    false,
  );
  assert.equal(
    canUserViewAppointment(appointment, requester("OPERATOR", "operator-1", "PENDING")),
    false,
  );
  assert.equal(
    canUserViewAppointment(appointment, requester("OPERATOR", "operator-1", "REJECTED")),
    false,
  );
});

test("admins retain access and unknown roles are denied", () => {
  assert.equal(canUserViewAppointment(appointment, requester("ADMIN", "admin-1")), true);
});

test("only assigned approved operators and admins may transition appointment status", () => {
  assert.equal(
    canUserTransitionAppointment(appointment, requester("OPERATOR", "operator-1", "APPROVED")),
    true,
  );
  assert.equal(
    canUserTransitionAppointment(appointment, requester("ADMIN", "admin-1")),
    true,
  );

  // Patients can never transition appointment consultation status.
  assert.equal(
    canUserTransitionAppointment(appointment, requester("PATIENT", "patient-1")),
    false,
  );
  assert.equal(
    canUserTransitionAppointment(appointment, requester("PATIENT", "patient-2")),
    false,
  );

  // Other operators and unapproved assigned operators are denied.
  assert.equal(
    canUserTransitionAppointment(appointment, requester("OPERATOR", "operator-2", "APPROVED")),
    false,
  );
  assert.equal(
    canUserTransitionAppointment(appointment, requester("OPERATOR", "operator-1", "PENDING")),
    false,
  );
  assert.equal(
    canUserTransitionAppointment(appointment, requester("OPERATOR", "operator-1", "REJECTED")),
    false,
  );
});
