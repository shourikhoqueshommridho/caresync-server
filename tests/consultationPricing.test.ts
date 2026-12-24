import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../src/utils/appError";
import { validateCreateAppointmentInput } from "../src/utils/bookingValidator";
import {
  CONSULTATION_MODE_FEE_MINOR_UNITS,
  CONSULTATION_PRICING_CURRENCY,
  calculateConsultationFeeFromModes,
  normalizeConsultationModes,
} from "../src/utils/consultationPricing";

const BASE_APPOINTMENT_BODY = {
  operatorId: "507f1f77bcf86cd799439011",
  slotId: "507f1f77bcf86cd799439012",
  date: "2026-12-30",
  startTime: "10:00",
  patientName: "Amina Rahman",
  patientEmail: "amina@example.com",
  patientPhone: "+8801712345678",
  reason: "Follow-up consultation for blood pressure monitoring.",
};

test("calculates exact BDT pricing for video only, in-person only, and both modes", () => {
  const videoOnly = calculateConsultationFeeFromModes(["video"]);
  assert.deepEqual(videoOnly, {
    fee: 500,
    feeMinorUnits: 50_000,
    currency: CONSULTATION_PRICING_CURRENCY,
    consultationModes: ["video"],
  });

  const inPersonOnly = calculateConsultationFeeFromModes(["in-person"]);
  assert.deepEqual(inPersonOnly, {
    fee: 1000,
    feeMinorUnits: 100_000,
    currency: CONSULTATION_PRICING_CURRENCY,
    consultationModes: ["in-person"],
  });

  const bothModes = calculateConsultationFeeFromModes(["in-person", "video"]);
  assert.deepEqual(bothModes, {
    fee: 1500,
    feeMinorUnits: 150_000,
    currency: CONSULTATION_PRICING_CURRENCY,
    consultationModes: ["video", "in-person"],
  });
});

test("deduplicates duplicate selected modes so patients are never double-charged", () => {
  const duplicateVideo = calculateConsultationFeeFromModes(["video", "video"]);
  assert.equal(duplicateVideo.fee, 500);
  assert.equal(duplicateVideo.feeMinorUnits, 50_000);
  assert.deepEqual(duplicateVideo.consultationModes, ["video"]);

  const duplicateBoth = calculateConsultationFeeFromModes([
    "in-person",
    "video",
    "in-person",
  ]);
  assert.equal(duplicateBoth.fee, 1500);
  assert.equal(duplicateBoth.feeMinorUnits, 150_000);
  assert.deepEqual(duplicateBoth.consultationModes, ["video", "in-person"]);
});

test("rejects empty and unsupported consultation modes", () => {
  assert.throws(
    () => normalizeConsultationModes([]),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 400 &&
      err.code === "VALIDATION_ERROR",
  );

  assert.throws(
    () => calculateConsultationFeeFromModes(["phone"]),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 400 &&
      err.code === "VALIDATION_ERROR",
  );

  assert.throws(
    () => calculateConsultationFeeFromModes(["video", "home-visit"]),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 400 &&
      err.code === "VALIDATION_ERROR",
  );
});

test("validator accepts consultationModes array and legacy single consultationMode", () => {
  const multi = validateCreateAppointmentInput({
    ...BASE_APPOINTMENT_BODY,
    consultationModes: ["in-person", "video"],
  });
  assert.deepEqual(multi.consultationModes, ["video", "in-person"]);
  assert.equal(multi.consultationMode, "video");

  const legacy = validateCreateAppointmentInput({
    ...BASE_APPOINTMENT_BODY,
    consultationMode: "in-person",
  });
  assert.deepEqual(legacy.consultationModes, ["in-person"]);
  assert.equal(legacy.consultationMode, "in-person");
});

test("validator rejects empty or invalid consultationModes array", () => {
  assert.throws(
    () =>
      validateCreateAppointmentInput({
        ...BASE_APPOINTMENT_BODY,
        consultationModes: [],
      }),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 400 &&
      err.code === "VALIDATION_ERROR",
  );

  assert.throws(
    () =>
      validateCreateAppointmentInput({
        ...BASE_APPOINTMENT_BODY,
        consultationModes: ["video", "invalid-mode"],
      }),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 400 &&
      err.code === "VALIDATION_ERROR",
  );
});

test("manipulated client fee, amount, and currency fields are ignored completely", () => {
  const parsed = validateCreateAppointmentInput({
    ...BASE_APPOINTMENT_BODY,
    consultationModes: ["video", "in-person"],
    fee: 1,
    feeMinorUnits: 100,
    amount: 0,
    total_amount: 1,
    currency: "USD",
  }) as unknown as Record<string, unknown>;

  assert.equal("fee" in parsed, false);
  assert.equal("feeMinorUnits" in parsed, false);
  assert.equal("amount" in parsed, false);
  assert.equal("total_amount" in parsed, false);
  assert.equal("currency" in parsed, false);

  const serverPricing = calculateConsultationFeeFromModes(
    parsed["consultationModes"] as string[],
  );
  assert.equal(serverPricing.fee, 1500);
  assert.equal(serverPricing.feeMinorUnits, 150_000);
  assert.equal(serverPricing.currency, "BDT");
  assert.equal(
    serverPricing.feeMinorUnits,
    CONSULTATION_MODE_FEE_MINOR_UNITS.video +
      CONSULTATION_MODE_FEE_MINOR_UNITS["in-person"],
  );
});
