import {
  CONSULTATION_NOTE_ELIGIBLE_APPOINTMENT_STATUSES,
  MAX_PRESCRIPTION_MEDICINES,
  PRESCRIPTION_ELIGIBLE_APPOINTMENT_STATUSES,
  type CreateConsultationNoteInput,
  type CreatePrescriptionInput,
  type PrescriptionMedicine,
} from "../types/clinical";
import { AppError } from "./appError";

function readRequiredString(
  raw: Record<string, unknown>,
  field: string,
  label: string,
  minLen: number,
  maxLen: number,
): string {
  const value = raw[field];
  if (typeof value !== "string") {
    throw new AppError(`${label} is required.`, 400, "VALIDATION_ERROR");
  }
  const trimmed = value.trim();
  if (trimmed.length < minLen) {
    throw new AppError(
      `${label} must be at least ${minLen} characters.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  if (trimmed.length > maxLen) {
    throw new AppError(
      `${label} cannot exceed ${maxLen} characters.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  return trimmed;
}

function readOptionalString(
  raw: Record<string, unknown>,
  field: string,
  label: string,
  maxLen: number,
): string | undefined {
  const value = raw[field];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new AppError(`${label} must be text.`, 400, "VALIDATION_ERROR");
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length > maxLen) {
    throw new AppError(
      `${label} cannot exceed ${maxLen} characters.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  return trimmed;
}

export function validateCreatePrescriptionPayload(raw: unknown): CreatePrescriptionInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("Invalid prescription payload.", 400, "VALIDATION_ERROR");
  }

  const record = raw as Record<string, unknown>;
  const diagnosis = readRequiredString(record, "diagnosis", "Diagnosis", 2, 500);
  const additionalAdvice = readOptionalString(
    record,
    "additionalAdvice",
    "Additional advice",
    1500,
  );

  const rawMedicines = record["medicines"];
  if (!Array.isArray(rawMedicines) || rawMedicines.length === 0) {
    throw new AppError(
      "At least one medicine is required.",
      400,
      "VALIDATION_ERROR",
    );
  }

  if (rawMedicines.length > MAX_PRESCRIPTION_MEDICINES) {
    throw new AppError(
      `Cannot include more than ${MAX_PRESCRIPTION_MEDICINES} medicines in one prescription.`,
      400,
      "VALIDATION_ERROR",
    );
  }

  const medicines: PrescriptionMedicine[] = rawMedicines.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new AppError(
        `Medicine #${idx + 1} must be a valid object.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    const med = item as Record<string, unknown>;
    const name = readRequiredString(med, "name", `Medicine #${idx + 1} name`, 1, 150);
    const dosage = readRequiredString(med, "dosage", `Medicine #${idx + 1} dosage`, 1, 100);
    const frequency = readRequiredString(
      med,
      "frequency",
      `Medicine #${idx + 1} frequency`,
      1,
      100,
    );
    const duration = readRequiredString(
      med,
      "duration",
      `Medicine #${idx + 1} duration`,
      1,
      100,
    );
    const instructions = readOptionalString(
      med,
      "instructions",
      `Medicine #${idx + 1} instructions`,
      300,
    );

    return {
      name,
      dosage,
      frequency,
      duration,
      ...(instructions ? { instructions } : {}),
    };
  });

  return {
    diagnosis,
    medicines,
    ...(additionalAdvice ? { additionalAdvice } : {}),
  };
}

export function validateCreateConsultationNotePayload(
  raw: unknown,
): CreateConsultationNoteInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("Invalid consultation note payload.", 400, "VALIDATION_ERROR");
  }

  const record = raw as Record<string, unknown>;
  const chiefComplaint = readRequiredString(
    record,
    "chiefComplaint",
    "Chief complaint",
    2,
    500,
  );
  const symptoms = readRequiredString(record, "symptoms", "Symptoms", 2, 1500);
  const clinicalObservations = readRequiredString(
    record,
    "clinicalObservations",
    "Clinical observations",
    2,
    2500,
  );
  const diagnosis = readRequiredString(record, "diagnosis", "Diagnosis", 2, 1000);
  const treatmentPlan = readRequiredString(
    record,
    "treatmentPlan",
    "Treatment plan",
    2,
    2500,
  );
  const followUpInstructions = readRequiredString(
    record,
    "followUpInstructions",
    "Follow-up instructions",
    2,
    1500,
  );
  const additionalNotes = readOptionalString(
    record,
    "additionalNotes",
    "Additional notes",
    2000,
  );

  return {
    chiefComplaint,
    symptoms,
    clinicalObservations,
    diagnosis,
    treatmentPlan,
    followUpInstructions,
    ...(additionalNotes ? { additionalNotes } : {}),
  };
}

export function assertClinicalAppointmentEligible(
  appointment: { operatorId: { toString(): string }; status: string },
  operatorId: string,
  resource: "prescription" | "consultation_note",
): void {
  if (appointment.operatorId.toString() !== operatorId) {
    throw new AppError(
      "You do not have permission to manage clinical records for this appointment.",
      403,
      "FORBIDDEN",
    );
  }

  const allowedStatuses: readonly string[] =
    resource === "prescription"
      ? PRESCRIPTION_ELIGIBLE_APPOINTMENT_STATUSES
      : CONSULTATION_NOTE_ELIGIBLE_APPOINTMENT_STATUSES;

  if (!allowedStatuses.includes(appointment.status)) {
    const label = resource === "prescription" ? "prescriptions" : "consultation notes";
    throw new AppError(
      `Cannot create ${label} while appointment is in "${appointment.status}" status. Allowed statuses: ${allowedStatuses.join(", ")}.`,
      409,
      "APPOINTMENT_NOT_ELIGIBLE",
    );
  }
}

export function buildClinicalDocumentNumber(prefix: string, id: string): string {
  const normalized = id.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const suffix = normalized.length > 10 ? normalized.slice(-10) : normalized;
  return `${prefix}-${suffix || "RECORD"}`;
}
