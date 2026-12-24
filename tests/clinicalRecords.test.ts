import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Types } from "mongoose";
import {
  getConsultationNoteByAppointmentForOperator,
  getConsultationNoteByIdForOperator,
  getConsultationNotePdfDataForOperator,
  createConsultationNote,
} from "../src/services/consultationNoteService";
import {
  createPrescription,
  getPrescriptionByIdForOperator,
} from "../src/services/prescriptionService";
import { AppError } from "../src/utils/appError";
import {
  assertClinicalAppointmentEligible,
  buildClinicalDocumentNumber,
  validateCreateConsultationNotePayload,
  validateCreatePrescriptionPayload,
} from "../src/utils/clinicalValidation";

describe("clinical appointment eligibility & ownership", () => {
  for (const status of ["IN_PROGRESS", "COMPLETED"] as const) {
    it(`allows owning operator to create prescription for ${status} appointment`, () => {
      const operatorId = new Types.ObjectId();
      assert.doesNotThrow(() => {
        assertClinicalAppointmentEligible(
          { operatorId, status },
          operatorId.toString(),
          "prescription",
        );
      });
    });

    it(`allows owning operator to create consultation note for ${status} appointment`, () => {
      const operatorId = new Types.ObjectId();
      assert.doesNotThrow(() => {
        assertClinicalAppointmentEligible(
          { operatorId, status },
          operatorId.toString(),
          "consultation_note",
        );
      });
    });
  }

  it("blocks another operator with 403 FORBIDDEN", () => {
    const ownerId = new Types.ObjectId();
    const otherOperatorId = new Types.ObjectId();

    assert.throws(
      () =>
        assertClinicalAppointmentEligible(
          { operatorId: ownerId, status: "IN_PROGRESS" },
          otherOperatorId.toString(),
          "prescription",
        ),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 403);
        assert.equal(err.code, "FORBIDDEN");
        return true;
      },
    );
  });

  for (const status of ["PENDING_PAYMENT", "CONFIRMED", "CANCELLED", "EXPIRED"] as const) {
    it(`rejects prescription creation when appointment status is ${status}`, () => {
      const operatorId = new Types.ObjectId();
      assert.throws(
        () =>
          assertClinicalAppointmentEligible(
            { operatorId, status },
            operatorId.toString(),
            "prescription",
          ),
        (err: unknown) => {
          assert.ok(err instanceof AppError);
          assert.equal(err.statusCode, 409);
          assert.equal(err.code, "APPOINTMENT_NOT_ELIGIBLE");
          return true;
        },
      );
    });

    it(`rejects consultation note creation when appointment status is ${status}`, () => {
      const operatorId = new Types.ObjectId();
      assert.throws(
        () =>
          assertClinicalAppointmentEligible(
            { operatorId, status },
            operatorId.toString(),
            "consultation_note",
          ),
        (err: unknown) => {
          assert.ok(err instanceof AppError);
          assert.equal(err.statusCode, 409);
          assert.equal(err.code, "APPOINTMENT_NOT_ELIGIBLE");
          return true;
        },
      );
    });
  }
});

describe("prescription payload validation", () => {
  it("accepts a valid prescription with multiple medicines", () => {
    const result = validateCreatePrescriptionPayload({
      diagnosis: "  Acute upper respiratory infection  ",
      medicines: [
        {
          name: "Paracetamol",
          dosage: "500mg",
          frequency: "3 times daily",
          duration: "5 days",
          instructions: "After meals",
        },
        {
          name: "Cetirizine",
          dosage: "10mg",
          frequency: "Once nightly",
          duration: "5 days",
        },
      ],
      additionalAdvice: "Rest and drink warm fluids.",
    });

    assert.equal(result.diagnosis, "Acute upper respiratory infection");
    assert.equal(result.medicines.length, 2);
    assert.equal(result.medicines[0]?.instructions, "After meals");
    assert.equal(result.medicines[1]?.instructions, undefined);
    assert.equal(result.additionalAdvice, "Rest and drink warm fluids.");
  });

  it("rejects empty medicines array with 400 VALIDATION_ERROR", () => {
    assert.throws(
      () =>
        validateCreatePrescriptionPayload({
          diagnosis: "Viral fever",
          medicines: [],
        }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 400);
        assert.equal(err.code, "VALIDATION_ERROR");
        return true;
      },
    );
  });

  it("rejects medicine entries missing required fields", () => {
    assert.throws(
      () =>
        validateCreatePrescriptionPayload({
          diagnosis: "Migraine",
          medicines: [{ name: "Naproxen", dosage: "", frequency: "Twice daily", duration: "3 days" }],
        }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 400);
        assert.equal(err.code, "VALIDATION_ERROR");
        return true;
      },
    );
  });

  it("rejects prescription without diagnosis", () => {
    assert.throws(
      () =>
        validateCreatePrescriptionPayload({
          diagnosis: "",
          medicines: [{ name: "ORS", dosage: "1 sachet", frequency: "PRN", duration: "2 days" }],
        }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 400);
        assert.equal(err.code, "VALIDATION_ERROR");
        return true;
      },
    );
  });
});

describe("consultation note payload validation", () => {
  it("accepts a complete valid consultation note", () => {
    const result = validateCreateConsultationNotePayload({
      chiefComplaint: "Persistent headache for 3 days",
      symptoms: "Throbbing pain in temporal region, mild photophobia",
      clinicalObservations: "BP 120/80 mmHg, pulse 74 bpm, afebrile",
      diagnosis: "Tension-type headache",
      treatmentPlan: "Analgesics as needed, hydration, ergonomic posture",
      followUpInstructions: "Return in 7 days if symptoms persist",
      additionalNotes: "Advised sleep hygiene",
    });

    assert.equal(result.chiefComplaint, "Persistent headache for 3 days");
    assert.equal(result.additionalNotes, "Advised sleep hygiene");
  });

  it("rejects missing required fields with 400 VALIDATION_ERROR", () => {
    assert.throws(
      () =>
        validateCreateConsultationNotePayload({
          chiefComplaint: "Headache",
          symptoms: "Mild pain",
          clinicalObservations: "",
          diagnosis: "Tension headache",
          treatmentPlan: "Rest",
          followUpInstructions: "Follow up in 1 week",
        }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 400);
        assert.equal(err.code, "VALIDATION_ERROR");
        return true;
      },
    );
  });
});

describe("clinical ObjectId validation & PDF document number", () => {
  const operatorId = new Types.ObjectId().toString();

  it("rejects invalid ObjectIds on prescription & note endpoints with 400", async () => {
    await assert.rejects(
      () =>
        createPrescription(operatorId, "bad-id", {
          diagnosis: "Cold",
          medicines: [{ name: "Paracetamol", dosage: "500mg", frequency: "TID", duration: "3d" }],
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    await assert.rejects(
      () => getPrescriptionByIdForOperator(operatorId, "bad-id"),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    await assert.rejects(
      () =>
        createConsultationNote(operatorId, "bad-id", {
          chiefComplaint: "Fever",
          symptoms: "Chills",
          clinicalObservations: "Temp 100F",
          diagnosis: "Viral fever",
          treatmentPlan: "Supportive care",
          followUpInstructions: "Review in 3 days",
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    await assert.rejects(
      () => getConsultationNoteByAppointmentForOperator(operatorId, "bad-id"),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    await assert.rejects(
      () => getConsultationNoteByIdForOperator(operatorId, "bad-id"),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    await assert.rejects(
      () => getConsultationNotePdfDataForOperator(operatorId, "bad-id"),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );
  });

  it("generates deterministic sanitized document numbers", () => {
    assert.equal(
      buildClinicalDocumentNumber("CS-NOTE", "507f1f77bcf86cd799439011"),
      "CS-NOTE-D799439011",
    );
  });
});
