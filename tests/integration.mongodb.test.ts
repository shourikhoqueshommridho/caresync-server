/**
 * MongoDB-backed integration tests.
 *
 * Safety guarantees:
 * - Exclusively uses CARESYNC_TEST_MONGODB_URI (never falls back to MONGODB_URI).
 * - Safely skips when CARESYNC_TEST_MONGODB_URI is not configured.
 * - Validates that any URI database name clearly identifies a dedicated test DB.
 * - Runs against an isolated per-run database name and drops only that validated DB on exit.
 * - Never prints credentials or connection strings.
 */
import assert from "node:assert/strict";
import mongoose, { Types } from "mongoose";
import { after, before, test } from "node:test";
import type { AuthenticatedUser } from "../src/types/auth";
import type {
  AppointmentStatus,
  CreateSlotInput,
  PaymentStatus,
  SupportedCurrency,
} from "../src/types/booking";
import { Appointment } from "../src/models/Appointment";
import { Payment } from "../src/models/Payment";
import { Review } from "../src/models/Review";
import { Slot } from "../src/models/Slot";
import { SlotScheduleLock } from "../src/models/SlotScheduleLock";
import { User } from "../src/models/User";
import { isLeaseOwnedBy } from "../src/utils/scheduleLock";
import { acquireScheduleLock, createOperatorSlot } from "../src/services/slotService";
import { cleanupExpiredReservations } from "../src/services/reservationCleanupService";
import {
  cancelPatientAppointment,
  createAppointment,
  transitionAppointmentStatus,
} from "../src/services/appointmentService";
import {
  applyVerifiedPaymentEvidence,
  initiatePayment,
  recordFailedPayment,
} from "../src/services/paymentService";
import { getOperatorAnalytics } from "../src/services/analyticsService";
import {
  resolveTestMongoConfig,
  shouldDropTestDatabase,
} from "./testDatabaseSafety";

const testConfig = resolveTestMongoConfig(process.env["CARESYNC_TEST_MONGODB_URI"]);
const skip = testConfig ? false : "CARESYNC_TEST_MONGODB_URI is not configured";
let supportsTransactions = false;

before(async () => {
  if (!testConfig) {
    return;
  }
  await mongoose.connect(testConfig.uri, {
    dbName: testConfig.targetDbName,
    serverSelectionTimeoutMS: 10_000,
  });

  // Sync indexes only inside the isolated disposable test database.
  await Promise.all([
    User.syncIndexes(),
    Slot.syncIndexes(),
    Appointment.syncIndexes(),
    SlotScheduleLock.syncIndexes(),
    Payment.syncIndexes(),
    Review.syncIndexes(),
  ]);

  const db = mongoose.connection.db;
  if (db) {
    const hello = await db.admin().command({ hello: 1 });
    supportsTransactions = Boolean(
      (typeof hello["setName"] === "string" && hello["setName"].length > 0) ||
        hello["msg"] === "isdbgrid",
    );
  }
});

after(async () => {
  if (mongoose.connection.readyState !== 0) {
    const connectedDbName = mongoose.connection.name;
    if (
      testConfig &&
      connectedDbName === testConfig.targetDbName &&
      shouldDropTestDatabase(connectedDbName)
    ) {
      await mongoose.connection.dropDatabase();
    }
    await mongoose.disconnect();
  }
});

function slotInput(
  startTime: string,
  endTime: string,
  date = "2027-01-04",
  currency: SupportedCurrency = "BDT",
): CreateSlotInput {
  return {
    date,
    startTime,
    endTime,
    timezone: "UTC",
    startAt: new Date(`${date}T${startTime}:00.000Z`),
    endAt: new Date(`${date}T${endTime}:00.000Z`),
    consultationModes: ["video"],
    fee: 50,
    feeMinorUnits: 5000,
    currency,
  };
}

async function createTestUser(params: {
  role: "PATIENT" | "OPERATOR" | "ADMIN";
  name?: string;
  operatorApprovalStatus?: "PENDING" | "APPROVED" | "REJECTED";
  isActive?: boolean;
}): Promise<Types.ObjectId> {
  const uniqueSuffix = new Types.ObjectId().toString();
  const doc = await User.create({
    name: params.name ?? `Test ${params.role}`,
    email: `${params.role.toLowerCase()}-${uniqueSuffix}@example.test`,
    password: "test-only-hashed-password-placeholder",
    role: params.role,
    isActive: params.isActive ?? true,
    ...(params.role === "OPERATOR"
      ? { operatorApprovalStatus: params.operatorApprovalStatus ?? "APPROVED" }
      : {}),
  });
  return doc._id as Types.ObjectId;
}

function asRequester(
  id: Types.ObjectId,
  role: AuthenticatedUser["role"],
  operatorApprovalStatus?: AuthenticatedUser["operatorApprovalStatus"],
): AuthenticatedUser {
  const user: AuthenticatedUser = {
    id: id.toString(),
    email: `${role.toLowerCase()}-${id.toString()}@example.test`,
    role,
  };
  if (operatorApprovalStatus !== undefined) {
    user.operatorApprovalStatus = operatorApprovalStatus;
  }
  return user;
}

function getErrorCode(error: unknown): string | number | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" || typeof code === "number") {
      return code;
    }
  }
  return undefined;
}

async function makeAppointment(params: {
  operatorId: Types.ObjectId;
  slotId: Types.ObjectId;
  patientId: Types.ObjectId;
  slotToken: string;
  slotStatus?: "AVAILABLE" | "RESERVED" | "BOOKED" | "BLOCKED";
  status: AppointmentStatus;
  paymentStatus: PaymentStatus;
  expiresAt: Date;
  date?: string;
  startTime?: string;
  endTime?: string;
  currency?: SupportedCurrency;
}): Promise<Types.ObjectId> {
  const date = params.date ?? "2027-01-04";
  const startTime = params.startTime ?? "11:00";
  const endTime = params.endTime ?? "11:30";
  const currency = params.currency ?? "USD";

  await Slot.create({
    _id: params.slotId,
    ...slotInput(startTime, endTime, date, currency),
    operatorId: params.operatorId,
    status: params.slotStatus ?? "RESERVED",
    reservationToken: params.slotToken,
    reservedAt: new Date(),
    reservationExpiresAt: params.expiresAt,
  });

  const appointment = await Appointment.create({
    patientId: params.patientId,
    operatorId: params.operatorId,
    slotId: params.slotId,
    consultationMode: "video",
    date,
    startTime,
    endTime,
    timezone: "UTC",
    startAt: new Date(`${date}T${startTime}:00.000Z`),
    endAt: new Date(`${date}T${endTime}:00.000Z`),
    patientName: "Test Patient",
    patientEmail: "patient@example.test",
    patientPhone: "+8801000000000",
    reason: "Routine consultation for follow-up.",
    fee: 50,
    feeMinorUnits: 5000,
    currency,
    status: params.status,
    paymentStatus: params.paymentStatus,
    reservationToken: params.slotToken,
    reservationExpiresAt: params.expiresAt,
  });

  return appointment._id as Types.ObjectId;
}

// ---------------------------------------------------------------------------
// 1. Existing Slot, Lock, Cleanup & Cancellation Integration Tests
// ---------------------------------------------------------------------------

test("adjacent slots can be created", { skip }, async () => {
  const operatorId = new Types.ObjectId().toString();
  await createOperatorSlot(operatorId, slotInput("09:00", "09:30"));
  await createOperatorSlot(operatorId, slotInput("09:30", "10:00"));

  const count = await Slot.countDocuments({ operatorId: new Types.ObjectId(operatorId) });
  assert.equal(count, 2);
});

test("two concurrent requests cannot create overlapping slots", { skip }, async () => {
  const operatorId = new Types.ObjectId().toString();
  const results = await Promise.allSettled([
    createOperatorSlot(operatorId, slotInput("10:00", "11:00")),
    createOperatorSlot(operatorId, slotInput("10:30", "11:30")),
  ]);

  const fulfilled = results.filter((result) => result.status === "fulfilled");
  const rejected = results.filter((result) => result.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);

  const count = await Slot.countDocuments({ operatorId: new Types.ObjectId(operatorId) });
  assert.equal(count, 1);
});

test("renewal extends the lease, expired owners cannot write, and release is owner-scoped", { skip }, async () => {
  const operatorId = new Types.ObjectId();
  const date = "2027-01-05";
  const firstLease = await acquireScheduleLock(operatorId, date);
  const firstLock = await SlotScheduleLock.findOne({ operatorId, date });
  assert.ok(firstLock);
  const firstFence = firstLock.fence;

  await firstLease.renew();
  const renewed = await SlotScheduleLock.findOne({ operatorId, date });
  assert.ok(renewed);
  assert.ok(renewed.lockUntil.getTime() > Date.now());

  // Force the lease to expire to emulate a long critical section that ran over.
  await SlotScheduleLock.updateOne(
    { operatorId, date },
    { $set: { lockUntil: new Date(0) } },
  );
  const secondLease = await acquireScheduleLock(operatorId, date);
  const secondLock = await SlotScheduleLock.findOne({ operatorId, date });
  assert.ok(secondLock);
  assert.ok(secondLock.fence > firstFence);

  // The stale owner is fenced out: it cannot renew and cannot own the new lease.
  await assert.rejects(() => firstLease.renew());
  assert.equal(
    isLeaseOwnedBy(secondLock, firstLease.owner, firstFence, new Date()),
    false,
  );

  // Releasing from the stale owner must not release the new owner's lock.
  await firstLease.release();
  const afterStaleRelease = await SlotScheduleLock.findOne({ operatorId, date });
  assert.ok(afterStaleRelease);
  assert.equal(afterStaleRelease.lockOwner, secondLease.owner);
  assert.equal(afterStaleRelease.fence, secondLock.fence);

  await secondLease.release();
});

test("cleanup never expires a verified-payment appointment and is idempotent", { skip }, async () => {
  const operatorId = new Types.ObjectId();
  const patientId = new Types.ObjectId();
  const slotId = new Types.ObjectId();
  const past = new Date(Date.now() - 60_000);

  await makeAppointment({
    operatorId,
    slotId,
    patientId,
    slotToken: "paid-token",
    status: "PENDING_PAYMENT",
    paymentStatus: "PAID",
    expiresAt: past,
  });
  const paidResult = await cleanupExpiredReservations();
  assert.equal(paidResult.expiredAppointments, 0);
  const paidAppointment = await Appointment.findOne({ slotId });
  assert.equal(paidAppointment?.status, "PENDING_PAYMENT");
  assert.equal((await Slot.findById(slotId))?.status, "RESERVED");

  const unpaidSlotId = new Types.ObjectId();
  await makeAppointment({
    operatorId,
    slotId: unpaidSlotId,
    patientId,
    slotToken: "unpaid-token",
    status: "PENDING_PAYMENT",
    paymentStatus: "UNPAID",
    expiresAt: past,
  });
  const first = await cleanupExpiredReservations();
  assert.equal(first.expiredAppointments, 1);
  const second = await cleanupExpiredReservations();
  assert.equal(second.expiredAppointments, 0);
  assert.equal((await Slot.findById(unpaidSlotId))?.status, "AVAILABLE");
});

test("patient cancellation cannot cancel a paid appointment", { skip }, async () => {
  const operatorId = new Types.ObjectId();
  const patientId = new Types.ObjectId();
  const slotId = new Types.ObjectId();
  const token = "cancel-paid-token";

  await makeAppointment({
    operatorId,
    slotId,
    patientId,
    slotToken: token,
    status: "PENDING_PAYMENT",
    paymentStatus: "PAID",
    expiresAt: new Date(Date.now() + 600_000),
  });
  const appointment = await Appointment.findOne({ slotId });
  assert.ok(appointment);

  await assert.rejects(
    () => cancelPatientAppointment(patientId.toString(), appointment._id.toString()),
    (error: unknown) => {
      const code = getErrorCode(error);
      return code === "PAYMENT_TRANSITION_IN_PROGRESS" || code === "APPOINTMENT_NOT_CANCELLABLE";
    },
  );
  assert.equal((await Slot.findById(slotId))?.status, "RESERVED");
});

// ---------------------------------------------------------------------------
// 2. Concurrent Appointment Booking
// ---------------------------------------------------------------------------

test("two patients racing for the same slot produce exactly one active booking", { skip }, async () => {
  const operatorId = await createTestUser({ role: "OPERATOR", operatorApprovalStatus: "APPROVED" });
  const patientOneId = await createTestUser({ role: "PATIENT" });
  const patientTwoId = await createTestUser({ role: "PATIENT" });

  const date = "2027-02-10";
  const createdSlot = await Slot.create({
    ...slotInput("14:00", "14:30", date),
    operatorId,
    status: "AVAILABLE",
  });
  const slotId = (createdSlot._id as Types.ObjectId).toString();

  const bookingPayload = (name: string, email: string) => ({
    operatorId: operatorId.toString(),
    slotId,
    consultationMode: "video" as const,
    date,
    startTime: "14:00",
    patientName: name,
    patientEmail: email,
    patientPhone: "+8801711111111",
    reason: "Follow-up consultation for persistent migraine symptoms.",
  });

  const results = await Promise.allSettled([
    createAppointment(
      patientOneId.toString(),
      bookingPayload("Patient One", "one@example.test"),
    ),
    createAppointment(
      patientTwoId.toString(),
      bookingPayload("Patient Two", "two@example.test"),
    ),
  ]);

  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);

  const losingReason = rejected[0]?.reason as unknown;
  const losingCode = getErrorCode(losingReason);
  assert.ok(
    losingCode === "SLOT_UNAVAILABLE" || losingCode === "SLOT_ALREADY_BOOKED",
    `Expected conflict code, got ${String(losingCode)}`,
  );

  const activeCount = await Appointment.countDocuments({
    slotId: createdSlot._id,
    status: { $in: ["PENDING_PAYMENT", "CONFIRMED", "IN_PROGRESS", "COMPLETED"] },
  });
  assert.equal(activeCount, 1);
  assert.equal((await Slot.findById(createdSlot._id))?.status, "RESERVED");
});

// ---------------------------------------------------------------------------
// 3. Appointment Status Transitions (CONFIRMED -> IN_PROGRESS -> COMPLETED)
// ---------------------------------------------------------------------------

test("enforces role, ownership, approval, payment, and state rules for status transitions", { skip }, async () => {
  const operatorId = new Types.ObjectId();
  const otherOperatorId = new Types.ObjectId();
  const adminId = new Types.ObjectId();
  const patientId = new Types.ObjectId();
  const slotId = new Types.ObjectId();
  const appointmentId = await makeAppointment({
    operatorId,
    slotId,
    patientId,
    slotToken: "transition-paid-token",
    slotStatus: "BOOKED",
    status: "CONFIRMED",
    paymentStatus: "PAID",
    expiresAt: new Date(Date.now() + 600_000),
    date: "2027-02-11",
  });

  // Patient cannot transition appointment status.
  await assert.rejects(
    () => transitionAppointmentStatus(appointmentId.toString(), asRequester(patientId, "PATIENT"), "IN_PROGRESS"),
    (error: unknown) => getErrorCode(error) === "FORBIDDEN",
  );

  // Unassigned approved operator cannot transition another operator's appointment.
  await assert.rejects(
    () =>
      transitionAppointmentStatus(
        appointmentId.toString(),
        asRequester(otherOperatorId, "OPERATOR", "APPROVED"),
        "IN_PROGRESS",
      ),
    (error: unknown) => getErrorCode(error) === "FORBIDDEN",
  );

  // Unapproved assigned operator cannot transition.
  await assert.rejects(
    () =>
      transitionAppointmentStatus(
        appointmentId.toString(),
        asRequester(operatorId, "OPERATOR", "PENDING"),
        "IN_PROGRESS",
      ),
    (error: unknown) => getErrorCode(error) === "OPERATOR_NOT_APPROVED",
  );

  // Skipping CONFIRMED -> COMPLETED is rejected.
  await assert.rejects(
    () =>
      transitionAppointmentStatus(
        appointmentId.toString(),
        asRequester(operatorId, "OPERATOR", "APPROVED"),
        "COMPLETED",
      ),
    (error: unknown) => getErrorCode(error) === "INVALID_APPOINTMENT_TRANSITION",
  );

  // Assigned approved operator starts consultation: CONFIRMED -> IN_PROGRESS.
  const started = await transitionAppointmentStatus(
    appointmentId.toString(),
    asRequester(operatorId, "OPERATOR", "APPROVED"),
    "IN_PROGRESS",
  );
  assert.equal(started.appointment.status, "IN_PROGRESS");

  // Duplicate IN_PROGRESS transition rejected.
  await assert.rejects(
    () =>
      transitionAppointmentStatus(
        appointmentId.toString(),
        asRequester(operatorId, "OPERATOR", "APPROVED"),
        "IN_PROGRESS",
      ),
    (error: unknown) => getErrorCode(error) === "DUPLICATE_STATUS_TRANSITION",
  );

  // Complete consultation: IN_PROGRESS -> COMPLETED. Slot stays BOOKED.
  const completed = await transitionAppointmentStatus(
    appointmentId.toString(),
    asRequester(operatorId, "OPERATOR", "APPROVED"),
    "COMPLETED",
  );
  assert.equal(completed.appointment.status, "COMPLETED");
  assert.equal((await Slot.findById(slotId))?.status, "BOOKED");

  // Duplicate COMPLETED and backward IN_PROGRESS transitions rejected.
  await assert.rejects(
    () =>
      transitionAppointmentStatus(
        appointmentId.toString(),
        asRequester(adminId, "ADMIN"),
        "COMPLETED",
      ),
    (error: unknown) => getErrorCode(error) === "DUPLICATE_STATUS_TRANSITION",
  );
  await assert.rejects(
    () =>
      transitionAppointmentStatus(
        appointmentId.toString(),
        asRequester(adminId, "ADMIN"),
        "IN_PROGRESS",
      ),
    (error: unknown) => getErrorCode(error) === "INVALID_APPOINTMENT_TRANSITION",
  );

  // Admin can transition a second PAID/CONFIRMED appointment directly.
  const adminApptId = await makeAppointment({
    operatorId,
    slotId: new Types.ObjectId(),
    patientId,
    slotToken: "admin-transition-token",
    slotStatus: "BOOKED",
    status: "CONFIRMED",
    paymentStatus: "PAID",
    expiresAt: new Date(Date.now() + 600_000),
    date: "2027-02-12",
  });
  const adminStarted = await transitionAppointmentStatus(
    adminApptId.toString(),
    asRequester(adminId, "ADMIN"),
    "IN_PROGRESS",
  );
  assert.equal(adminStarted.appointment.status, "IN_PROGRESS");

  // Unpaid CONFIRMED appointment cannot start.
  const unpaidApptId = await makeAppointment({
    operatorId,
    slotId: new Types.ObjectId(),
    patientId,
    slotToken: "unpaid-start-token",
    slotStatus: "RESERVED",
    status: "CONFIRMED",
    paymentStatus: "UNPAID",
    expiresAt: new Date(Date.now() + 600_000),
    date: "2027-02-13",
  });
  await assert.rejects(
    () =>
      transitionAppointmentStatus(
        unpaidApptId.toString(),
        asRequester(operatorId, "OPERATOR", "APPROVED"),
        "IN_PROGRESS",
      ),
    (error: unknown) => getErrorCode(error) === "APPOINTMENT_NOT_PAID",
  );
});

// ---------------------------------------------------------------------------
// 4. Verified Payment Evidence & Reconciliation
// ---------------------------------------------------------------------------

test("validates amount/currency, idempotency, downgrade protection, and reconciliation", { skip }, async () => {
  const operatorId = new Types.ObjectId();
  const patientId = new Types.ObjectId();
  const slotId = new Types.ObjectId();
  const appointmentId = await makeAppointment({
    operatorId,
    slotId,
    patientId,
    slotToken: "pay-verify-token",
    status: "PENDING_PAYMENT",
    paymentStatus: "UNPAID",
    expiresAt: new Date(Date.now() + 600_000),
    date: "2027-03-01",
  });

  const { payment } = await initiatePayment(
    patientId.toString(),
    { appointmentId: appointmentId.toString(), idempotencyKey: "idem-verify-0001" },
    "mock-provider",
  );
  const now = new Date();

  // Amount mismatch rejected.
  await assert.rejects(
    () =>
      applyVerifiedPaymentEvidence(payment.id, {
        providerEventId: "evt_bad_amount_1",
        amountMinorUnits: 4999,
        currency: "USD",
        verifiedAt: now,
      }),
    (error: unknown) => getErrorCode(error) === "PAYMENT_AMOUNT_MISMATCH",
  );

  // Currency mismatch rejected.
  await assert.rejects(
    () =>
      applyVerifiedPaymentEvidence(payment.id, {
        providerEventId: "evt_bad_currency_1",
        amountMinorUnits: 5000,
        currency: "BDT",
        verifiedAt: now,
      }),
    (error: unknown) => getErrorCode(error) === "PAYMENT_CURRENCY_MISMATCH",
  );

  // Nothing was mutated by rejected evidence.
  assert.equal((await Payment.findById(payment.id))?.status, "INITIATED");
  assert.equal((await Appointment.findById(appointmentId))?.status, "PENDING_PAYMENT");

  // Matching verified evidence confirms appointment and books slot.
  const settled = await applyVerifiedPaymentEvidence(payment.id, {
    providerEventId: "evt_valid_0001",
    amountMinorUnits: 5000,
    currency: "USD",
    verifiedAt: now,
  });
  assert.equal(settled.payment.status, "PAID");
  assert.equal(settled.payment.reconciliationStatus, "NONE");
  assert.equal((await Appointment.findById(appointmentId))?.status, "CONFIRMED");
  assert.equal((await Appointment.findById(appointmentId))?.paymentStatus, "PAID");
  assert.equal((await Slot.findById(slotId))?.status, "BOOKED");

  // Replaying exact same providerEventId is idempotent.
  const replay = await applyVerifiedPaymentEvidence(payment.id, {
    providerEventId: "evt_valid_0001",
    amountMinorUnits: 5000,
    currency: "USD",
    verifiedAt: now,
  });
  assert.equal(replay.payment.status, "PAID");
  assert.equal(replay.payment.reconciliationStatus, "NONE");

  // Already-PAID payment cannot be downgraded to FAILED.
  await assert.rejects(
    () => recordFailedPayment(payment.id, "evt_fail_after_paid", "Late failure webhook"),
    (error: unknown) => getErrorCode(error) === "PAYMENT_INVALID_TRANSITION",
  );
  assert.equal((await Payment.findById(payment.id))?.status, "PAID");
});

test("flags MANUAL_REFUND_REQUIRED when provider settles an ineligible appointment", { skip }, async () => {
  const operatorId = new Types.ObjectId();
  const patientId = new Types.ObjectId();
  const slotId = new Types.ObjectId();
  const appointmentId = await makeAppointment({
    operatorId,
    slotId,
    patientId,
    slotToken: "reconcile-token",
    status: "PENDING_PAYMENT",
    paymentStatus: "UNPAID",
    expiresAt: new Date(Date.now() + 600_000),
    date: "2027-03-02",
  });

  const { payment } = await initiatePayment(
    patientId.toString(),
    { appointmentId: appointmentId.toString(), idempotencyKey: "idem-reconcile-0001" },
    "mock-provider",
  );

  // Patient cancels appointment before provider webhook arrives.
  await cancelPatientAppointment(patientId.toString(), appointmentId.toString());
  assert.equal((await Appointment.findById(appointmentId))?.status, "CANCELLED");

  const settledAt = new Date();
  const reconciled = await applyVerifiedPaymentEvidence(payment.id, {
    providerEventId: "evt_late_settlement_0001",
    amountMinorUnits: 5000,
    currency: "USD",
    verifiedAt: settledAt,
  });

  // Never falsely confirm the cancelled appointment; flag for manual refund.
  assert.equal(reconciled.payment.status, "PAID");
  assert.equal(reconciled.payment.reconciliationStatus, "MANUAL_REFUND_REQUIRED");
  assert.ok(reconciled.payment.reconciliationReason);
  assert.ok(reconciled.payment.reconciliationFlaggedAt);
  assert.equal((await Appointment.findById(appointmentId))?.status, "CANCELLED");
  assert.equal((await Appointment.findById(appointmentId))?.paymentStatus, "UNPAID");

  // Idempotent replay preserves MANUAL_REFUND_REQUIRED state.
  const replay = await applyVerifiedPaymentEvidence(payment.id, {
    providerEventId: "evt_late_settlement_0001",
    amountMinorUnits: 5000,
    currency: "USD",
    verifiedAt: settledAt,
  });
  assert.equal(replay.payment.status, "PAID");
  assert.equal(replay.payment.reconciliationStatus, "MANUAL_REFUND_REQUIRED");
});

test(
  "replica-set transaction topology check for multi-document payment settlement",
  {
    skip: skip
      ? skip
      : supportsTransactions
        ? false
        : "Connected MongoDB deployment is standalone (no replica-set transactions supported)",
  },
  async () => {
    const operatorId = new Types.ObjectId();
    const patientId = new Types.ObjectId();
    const slotId = new Types.ObjectId();
    const appointmentId = await makeAppointment({
      operatorId,
      slotId,
      patientId,
      slotToken: "tx-verify-token",
      status: "PENDING_PAYMENT",
      paymentStatus: "UNPAID",
      expiresAt: new Date(Date.now() + 600_000),
      date: "2027-03-03",
    });

    const { payment } = await initiatePayment(
      patientId.toString(),
      { appointmentId: appointmentId.toString(), idempotencyKey: "idem-tx-0001" },
      "mock-provider",
    );

    const settled = await applyVerifiedPaymentEvidence(payment.id, {
      providerEventId: "evt_tx_0001",
      amountMinorUnits: 5000,
      currency: "USD",
      verifiedAt: new Date(),
    });
    assert.equal(settled.payment.status, "PAID");
    assert.equal((await Appointment.findById(appointmentId))?.status, "CONFIRMED");
    assert.equal((await Slot.findById(slotId))?.status, "BOOKED");
  },
);

// ---------------------------------------------------------------------------
// 5. Operator Analytics Aggregation
// ---------------------------------------------------------------------------

test("aggregates monthly appointments, verified revenue by currency, and approved ratings only", { skip }, async () => {
  const opA = await createTestUser({ role: "OPERATOR", operatorApprovalStatus: "APPROVED" });
  const opB = await createTestUser({ role: "OPERATOR", operatorApprovalStatus: "APPROVED" });
  const emptyOp = await createTestUser({ role: "OPERATOR", operatorApprovalStatus: "APPROVED" });
  const patientId = new Types.ObjectId();

  // Zero-data operator returns empty arrays and null average rating.
  const emptyAnalytics = await getOperatorAnalytics(emptyOp.toString(), {});
  assert.deepEqual(emptyAnalytics.revenueByCurrency, []);
  assert.deepEqual(emptyAnalytics.monthlyAppointments, []);
  assert.equal(emptyAnalytics.ratings.averageRating, null);
  assert.equal(emptyAnalytics.ratings.reviewCount, 0);
  assert.equal(emptyAnalytics.summary.totalAppointments, 0);
  assert.equal(emptyAnalytics.summary.totalPaidTransactions, 0);
  assert.equal(emptyAnalytics.summary.totalApprovedReviews, 0);

  // Appointments across two distinct months for opA, plus one for opB.
  const db = mongoose.connection.db;
  assert.ok(db);

  const apptJan1 = await makeAppointment({
    operatorId: opA,
    slotId: new Types.ObjectId(),
    patientId,
    slotToken: "ana-jan-1",
    status: "COMPLETED",
    paymentStatus: "PAID",
    expiresAt: new Date("2027-01-10T10:00:00.000Z"),
    date: "2027-01-10",
  });
  const apptJan2 = await makeAppointment({
    operatorId: opA,
    slotId: new Types.ObjectId(),
    patientId,
    slotToken: "ana-jan-2",
    status: "CONFIRMED",
    paymentStatus: "PAID",
    expiresAt: new Date("2027-01-11T10:00:00.000Z"),
    date: "2027-01-11",
  });
  const apptFeb1 = await makeAppointment({
    operatorId: opA,
    slotId: new Types.ObjectId(),
    patientId,
    slotToken: "ana-feb-1",
    status: "CANCELLED",
    paymentStatus: "UNPAID",
    expiresAt: new Date("2027-02-05T10:00:00.000Z"),
    date: "2027-02-05",
  });
  const apptOtherOp = await makeAppointment({
    operatorId: opB,
    slotId: new Types.ObjectId(),
    patientId,
    slotToken: "ana-opb-1",
    status: "COMPLETED",
    paymentStatus: "PAID",
    expiresAt: new Date("2027-01-12T10:00:00.000Z"),
    date: "2027-01-12",
  });

  await db.collection("appointments").updateMany(
    { _id: { $in: [apptJan1, apptJan2] } },
    { $set: { createdAt: new Date("2026-01-15T10:00:00.000Z") } },
  );
  await db.collection("appointments").updateOne(
    { _id: apptFeb1 },
    { $set: { createdAt: new Date("2026-02-15T10:00:00.000Z") } },
  );

  // Verified PAID payments for opA (USD & BDT), plus excluded statuses and opB payment.
  await Payment.create([
    {
      appointmentId: apptJan1,
      patientId,
      operatorId: opA,
      amountMinorUnits: 5000,
      currency: "USD",
      provider: "mock",
      status: "PAID",
      idempotencyKey: `ana-paid-usd-${new Types.ObjectId().toString()}`,
      providerEventId: `evt-ana-usd-${new Types.ObjectId().toString()}`,
      verifiedAt: new Date("2026-01-15T11:00:00.000Z"),
    },
    {
      appointmentId: apptJan2,
      patientId,
      operatorId: opA,
      amountMinorUnits: 120000,
      currency: "BDT",
      provider: "mock",
      status: "PAID",
      idempotencyKey: `ana-paid-bdt-${new Types.ObjectId().toString()}`,
      providerEventId: `evt-ana-bdt-${new Types.ObjectId().toString()}`,
      verifiedAt: new Date("2026-01-16T11:00:00.000Z"),
    },
    {
      appointmentId: apptFeb1,
      patientId,
      operatorId: opA,
      amountMinorUnits: 9999,
      currency: "USD",
      provider: "mock",
      status: "FAILED",
      idempotencyKey: `ana-failed-${new Types.ObjectId().toString()}`,
    },
    {
      appointmentId: new Types.ObjectId(),
      patientId,
      operatorId: opA,
      amountMinorUnits: 8888,
      currency: "USD",
      provider: "mock",
      status: "REFUNDED",
      idempotencyKey: `ana-refunded-${new Types.ObjectId().toString()}`,
      verifiedAt: new Date("2026-01-17T11:00:00.000Z"),
    },
    {
      appointmentId: new Types.ObjectId(),
      patientId,
      operatorId: opA,
      amountMinorUnits: 7777,
      currency: "USD",
      provider: "mock",
      status: "CANCELLED",
      idempotencyKey: `ana-cancelled-${new Types.ObjectId().toString()}`,
    },
    {
      appointmentId: apptOtherOp,
      patientId,
      operatorId: opB,
      amountMinorUnits: 30000,
      currency: "USD",
      provider: "mock",
      status: "PAID",
      idempotencyKey: `ana-opb-${new Types.ObjectId().toString()}`,
      providerEventId: `evt-ana-opb-${new Types.ObjectId().toString()}`,
      verifiedAt: new Date("2026-01-18T11:00:00.000Z"),
    },
  ]);

  // Approved reviews (5 and 4 -> avg 4.5), plus excluded PENDING/REJECTED and opB review.
  await Review.create([
    { appointmentId: apptJan1, patientId, operatorId: opA, rating: 5, moderationStatus: "APPROVED" },
    { appointmentId: apptJan2, patientId, operatorId: opA, rating: 4, moderationStatus: "APPROVED" },
    { appointmentId: apptFeb1, patientId, operatorId: opA, rating: 1, moderationStatus: "PENDING" },
    {
      appointmentId: new Types.ObjectId(),
      patientId,
      operatorId: opA,
      rating: 1,
      moderationStatus: "REJECTED",
    },
    { appointmentId: apptOtherOp, patientId, operatorId: opB, rating: 1, moderationStatus: "APPROVED" },
  ]);

  const analytics = await getOperatorAnalytics(opA.toString(), {});
  assert.deepEqual(analytics.revenueByCurrency, [
    { currency: "BDT", totalMinorUnits: 120000, transactionCount: 1 },
    { currency: "USD", totalMinorUnits: 5000, transactionCount: 1 },
  ]);
  assert.deepEqual(analytics.monthlyAppointments, [
    { month: "2026-01", count: 2 },
    { month: "2026-02", count: 1 },
  ]);
  assert.equal(analytics.ratings.averageRating, 4.5);
  assert.equal(analytics.ratings.reviewCount, 2);
  assert.equal(analytics.summary.totalAppointments, 3);
  assert.equal(analytics.summary.totalPaidTransactions, 2);
  assert.equal(analytics.summary.totalApprovedReviews, 2);
});

// ---------------------------------------------------------------------------
// 6. Database Index Integrity
// ---------------------------------------------------------------------------

test("enforces Slot and Appointment uniqueness indexes including IN_PROGRESS", { skip }, async () => {
  const slotIndexes = await Slot.collection.indexes();
  const slotUniqueInterval = slotIndexes.find(
    (idx) =>
      idx["unique"] === true &&
      idx["key"]?.["operatorId"] === 1 &&
      idx["key"]?.["date"] === 1 &&
      idx["key"]?.["startTime"] === 1 &&
      idx["key"]?.["endTime"] === 1,
  );
  assert.ok(slotUniqueInterval, "Slot unique interval index must exist");

  const appointmentIndexes = await Appointment.collection.indexes();
  const slotIdIndexes = appointmentIndexes.filter(
    (idx) => idx["key"]?.["slotId"] === 1 && Object.keys(idx["key"] ?? {}).length === 1,
  );
  assert.equal(slotIdIndexes.length, 1, "Expected exactly one single-field slotId index");

  const partialFilter = slotIdIndexes[0]?.["partialFilterExpression"] as
    | { status?: { $in?: string[] } }
    | undefined;
  assert.equal(slotIdIndexes[0]?.["unique"], true);
  assert.deepEqual(
    [...(partialFilter?.status?.$in ?? [])].sort(),
    ["COMPLETED", "CONFIRMED", "IN_PROGRESS", "PENDING_PAYMENT"],
  );

  // Verify duplicate active appointment is rejected by MongoDB (11000).
  const operatorId = new Types.ObjectId();
  const patientId = new Types.ObjectId();
  const activeSlotId = new Types.ObjectId();
  await makeAppointment({
    operatorId,
    slotId: activeSlotId,
    patientId,
    slotToken: "idx-active-1",
    status: "IN_PROGRESS",
    paymentStatus: "PAID",
    expiresAt: new Date(Date.now() + 600_000),
    date: "2027-04-01",
  });

  await assert.rejects(
    () =>
      Appointment.create({
        patientId,
        operatorId,
        slotId: activeSlotId,
        consultationMode: "video",
        date: "2027-04-01",
        startTime: "11:00",
        endTime: "11:30",
        timezone: "UTC",
        startAt: new Date("2027-04-01T11:00:00.000Z"),
        endAt: new Date("2027-04-01T11:30:00.000Z"),
        patientName: "Duplicate Active",
        patientEmail: "dup@example.test",
        patientPhone: "+8801000000000",
        reason: "Should fail due to partial unique index on slotId.",
        fee: 50,
        feeMinorUnits: 5000,
        currency: "USD",
        status: "PENDING_PAYMENT",
        paymentStatus: "UNPAID",
        reservationToken: "idx-active-2",
        reservationExpiresAt: new Date(Date.now() + 600_000),
      }),
    (error: unknown) => getErrorCode(error) === 11000,
  );

  // CANCELLED and EXPIRED appointments do not block a new active appointment on the same slotId.
  const reusableSlotId = new Types.ObjectId();
  await makeAppointment({
    operatorId,
    slotId: reusableSlotId,
    patientId,
    slotToken: "idx-cancelled",
    status: "CANCELLED",
    paymentStatus: "UNPAID",
    expiresAt: new Date(Date.now() + 600_000),
    date: "2027-04-02",
  });
  await Appointment.create({
    patientId,
    operatorId,
    slotId: reusableSlotId,
    consultationMode: "video",
    date: "2027-04-02",
    startTime: "11:00",
    endTime: "11:30",
    timezone: "UTC",
    startAt: new Date("2027-04-02T11:00:00.000Z"),
    endAt: new Date("2027-04-02T11:30:00.000Z"),
    patientName: "Expired Historical",
    patientEmail: "expired@example.test",
    patientPhone: "+8801000000000",
    reason: "Historical expired appointment on same slot.",
    fee: 50,
    feeMinorUnits: 5000,
    currency: "USD",
    status: "EXPIRED",
    paymentStatus: "UNPAID",
    reservationToken: "idx-expired",
    reservationExpiresAt: new Date(Date.now() - 60_000),
  });
  const rebooked = await Appointment.create({
    patientId,
    operatorId,
    slotId: reusableSlotId,
    consultationMode: "video",
    date: "2027-04-02",
    startTime: "11:00",
    endTime: "11:30",
    timezone: "UTC",
    startAt: new Date("2027-04-02T11:00:00.000Z"),
    endAt: new Date("2027-04-02T11:30:00.000Z"),
    patientName: "Rebooked Active",
    patientEmail: "rebooked@example.test",
    patientPhone: "+8801000000000",
    reason: "Valid rebooking after cancelled and expired records.",
    fee: 50,
    feeMinorUnits: 5000,
    currency: "USD",
    status: "PENDING_PAYMENT",
    paymentStatus: "UNPAID",
    reservationToken: "idx-rebooked",
    reservationExpiresAt: new Date(Date.now() + 600_000),
  });
  assert.equal(rebooked.status, "PENDING_PAYMENT");
});
