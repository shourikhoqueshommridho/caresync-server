import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyzeAppointmentSlotIndexes,
  buildBackfillPlan,
  isDryRunPlanUnchanged,
  planAppointmentBackfill,
  planSlotBackfill,
  type RawDocument,
} from "../src/migrations/backfillPlanner";

const SLOT_ID = "507f1f77bcf86cd799439011";
const APPOINTMENT_ID = "507f1f77bcf86cd799439012";
const PATIENT_ID = "507f1f77bcf86cd799439013";
const OPERATOR_ID = "507f1f77bcf86cd799439014";

function legacySlot(): RawDocument {
  return {
    _id: SLOT_ID,
    operatorId: OPERATOR_ID,
    date: "2026-06-15",
    startTime: "09:00",
    endTime: "09:30",
    timezone: "Asia/Dhaka",
    fee: 50,
    status: "AVAILABLE",
    consultationModes: ["video"],
  };
}

function legacyAppointment(): RawDocument {
  return {
    _id: APPOINTMENT_ID,
    patientId: PATIENT_ID,
    operatorId: OPERATOR_ID,
    slotId: SLOT_ID,
    consultationMode: "video",
    date: "2026-06-15",
    startTime: "09:00",
    endTime: "09:30",
    patientName: "Test Patient",
    patientEmail: "patient@example.com",
    patientPhone: "+8801000000000",
    reason: "Routine consultation for follow-up.",
    status: "PENDING_PAYMENT",
    reservationToken: "legacy-token",
  };
}

function applyPlan(doc: RawDocument, set: Record<string, unknown>): RawDocument {
  return { ...structuredClone(doc), ...set };
}

test("dry-run planning derives only safe fields and leaves the source document untouched", () => {
  const slot = legacySlot();
  const snapshot = structuredClone(slot);
  const result = planSlotBackfill(slot);

  assert.ok(result.update);
  assert.ok(result.issue);
  assert.equal((result.update.set["startAt"] as Date).toISOString(), "2026-06-15T03:00:00.000Z");
  assert.equal((result.update.set["endAt"] as Date).toISOString(), "2026-06-15T03:30:00.000Z");
  assert.equal(result.update.set["feeMinorUnits"], 5000);
  assert.ok(result.issue.reasons.some((reason) => reason.includes("currency")));
  assert.deepEqual(slot, snapshot, "planning must not mutate raw documents");
});

test("a second planning pass is idempotent", () => {
  const slot = legacySlot();
  const appointment = legacyAppointment();

  const first = buildBackfillPlan([slot], [appointment]);
  const updatedSlots = first.slots.updates.map((update) => applyPlan(slot, update.set));
  const updatedAppointments = first.appointments.updates.map((update) =>
    applyPlan(appointment, update.set),
  );
  const second = buildBackfillPlan(updatedSlots, updatedAppointments);

  assert.ok(first.slots.updates.length > 0);
  assert.ok(first.appointments.updates.length > 0);
  assert.equal(isDryRunPlanUnchanged(second), true);
});

test("appointment backfill copies authoritative slot values and reports unfabricable fields", () => {
  const slot = legacySlot();
  const slotById = new Map<string, RawDocument>([[SLOT_ID.toLowerCase(), slot]]);

  const result = planAppointmentBackfill(legacyAppointment(), slotById);
  assert.ok(result.update);
  assert.equal(result.update.set["paymentStatus"], "UNPAID");
  assert.equal(result.update.set["timezone"], "Asia/Dhaka");
  assert.equal(result.update.set["feeMinorUnits"], 5000);
  assert.equal(result.update.set["currency"], undefined); // slot also has no currency

  const withoutToken = legacyAppointment();
  delete withoutToken["reservationToken"];
  const missingToken = planAppointmentBackfill(withoutToken, slotById);
  assert.ok(missingToken.issue?.reasons.some((reason) => reason.includes("reservationToken")));
});

test("invalid/incomplete documents are reported instead of guessed", () => {
  const result = planSlotBackfill({ _id: SLOT_ID, fee: 50 });
  // Only the derivable field is written; the rest are reported, not guessed.
  assert.deepEqual(result.update?.set, { feeMinorUnits: 5000 });
  assert.ok(result.issue && result.issue.reasons.length >= 4);

  const ambiguous = planSlotBackfill({
    ...legacySlot(),
    timezone: "America/New_York",
    date: "2026-11-01",
    startTime: "01:30",
    endTime: "02:30",
  });
  assert.ok(
    ambiguous.issue?.reasons.some((reason) => reason.includes("ambiguous")),
    "ambiguous legacy local times must not be silently resolved",
  );
});

test("legacy plain unique slotId_1 index is detected as a conflict without modifying it", () => {
  const legacy = analyzeAppointmentSlotIndexes([
    { name: "slotId_1", key: { slotId: 1 }, unique: true },
  ]);
  assert.equal(legacy.conflict, true);
  assert.ok(legacy.messages[0]?.includes("Do NOT"));

  const partial = analyzeAppointmentSlotIndexes([
    {
      name: "slotId_1",
      key: { slotId: 1 },
      unique: true,
      partialFilterExpression: { status: { $in: ["PENDING_PAYMENT"] } },
    },
  ]);
  assert.equal(partial.conflict, false);

  const missing = analyzeAppointmentSlotIndexes([{ name: "_id_", key: { _id: 1 } }]);
  assert.equal(missing.conflict, false);
  assert.ok(missing.messages[0]?.includes("No unique slotId index"));
});
