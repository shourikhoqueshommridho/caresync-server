import { Types } from "mongoose";
import { Appointment } from "../models/Appointment";
import {
  ConsultationNote,
  toSafeConsultationNote,
  type ConsultationNoteDocument,
} from "../models/ConsultationNote";
import { DoctorProfessionalProfile } from "../models/DoctorProfessionalProfile";
import { User } from "../models/User";
import type { PaginationMeta } from "../types/booking";
import type {
  ConsultationNoteDetailData,
  ConsultationNotePdfData,
} from "../types/clinical";
import { AppError } from "../utils/appError";
import {
  assertClinicalAppointmentEligible,
  buildClinicalDocumentNumber,
  validateCreateConsultationNotePayload,
} from "../utils/clinicalValidation";
import { buildPagination } from "../utils/pagination";

export interface ConsultationNoteListResponseData {
  notes: ConsultationNoteDetailData[];
  pagination: PaginationMeta;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

async function hydrateConsultationNoteDetail(
  doc: ConsultationNoteDocument,
): Promise<ConsultationNoteDetailData> {
  const [appointment, doctorUser, patientUser, doctorProfile] = await Promise.all([
    Appointment.findById(doc.appointmentId).select(
      "date startTime endTime timezone consultationMode status patientName",
    ),
    User.findById(doc.operatorId).select("name"),
    User.findById(doc.patientId).select("name"),
    DoctorProfessionalProfile.findOne({
      operatorId: doc.operatorId,
      verificationStatus: "APPROVED",
    }).select("approvedSnapshot.designation"),
  ]);

  const designation =
    doctorProfile?.approvedSnapshot?.designation?.trim() || undefined;

  return {
    note: toSafeConsultationNote(doc),
    patient: {
      name: appointment?.patientName?.trim() || patientUser?.name?.trim() || "Patient",
    },
    doctor: {
      name: doctorUser?.name?.trim() || "Specialist",
      ...(designation ? { designation } : {}),
    },
    appointment: {
      id: doc.appointmentId.toString(),
      date: appointment?.date ?? "",
      startTime: appointment?.startTime ?? "",
      endTime: appointment?.endTime ?? "",
      timezone: appointment?.timezone ?? "Asia/Dhaka",
      consultationMode: appointment?.consultationMode ?? "in-person",
      status: appointment?.status ?? "COMPLETED",
    },
  };
}

export async function createConsultationNote(
  operatorId: string,
  appointmentId: string,
  rawInput: unknown,
): Promise<ConsultationNoteDetailData> {
  const trimmedAppointmentId = appointmentId.trim();
  if (!Types.ObjectId.isValid(trimmedAppointmentId)) {
    throw new AppError("Invalid appointment ID.", 400, "INVALID_APPOINTMENT_ID");
  }

  const input = validateCreateConsultationNotePayload(rawInput);

  const appointment = await Appointment.findById(trimmedAppointmentId);
  if (!appointment) {
    throw new AppError("Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
  }

  assertClinicalAppointmentEligible(appointment, operatorId, "consultation_note");

  // Guard against accidentally overwriting an existing note for this appointment.
  const existing = await ConsultationNote.findOne({
    appointmentId: appointment._id,
  }).select("_id");
  if (existing) {
    throw new AppError(
      "Consultation notes already exist for this appointment. View the saved record instead of overwriting it.",
      409,
      "CONSULTATION_NOTE_ALREADY_EXISTS",
    );
  }

  try {
    // Always derive operatorId and patientId from the persisted appointment record.
    const created = await ConsultationNote.create({
      appointmentId: appointment._id,
      patientId: appointment.patientId,
      operatorId: appointment.operatorId,
      chiefComplaint: input.chiefComplaint,
      symptoms: input.symptoms,
      clinicalObservations: input.clinicalObservations,
      diagnosis: input.diagnosis,
      treatmentPlan: input.treatmentPlan,
      followUpInstructions: input.followUpInstructions,
      ...(input.additionalNotes ? { additionalNotes: input.additionalNotes } : {}),
      consultationDate: new Date(),
    });

    return hydrateConsultationNoteDetail(created);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(
        "Consultation notes already exist for this appointment.",
        409,
        "CONSULTATION_NOTE_ALREADY_EXISTS",
      );
    }
    throw error;
  }
}

export async function listOperatorConsultationNotes(
  operatorId: string,
  options: { appointmentId?: string; page?: number; limit?: number } = {},
): Promise<ConsultationNoteListResponseData> {
  const page = options.page && options.page > 0 ? options.page : 1;
  const limit =
    options.limit && options.limit > 0 ? Math.min(options.limit, 50) : 20;

  const filter: Record<string, unknown> = {
    operatorId: new Types.ObjectId(operatorId),
  };

  if (options.appointmentId) {
    const trimmed = options.appointmentId.trim();
    if (!Types.ObjectId.isValid(trimmed)) {
      throw new AppError("Invalid appointment ID.", 400, "INVALID_APPOINTMENT_ID");
    }
    filter["appointmentId"] = new Types.ObjectId(trimmed);
  }

  const skip = (page - 1) * limit;
  const [docs, total] = await Promise.all([
    ConsultationNote.find(filter)
      .sort({ consultationDate: -1, _id: -1 })
      .skip(skip)
      .limit(limit),
    ConsultationNote.countDocuments(filter),
  ]);

  const notes = await Promise.all(docs.map(hydrateConsultationNoteDetail));
  return {
    notes,
    pagination: buildPagination(page, limit, total),
  };
}

export async function getConsultationNoteByAppointmentForOperator(
  operatorId: string,
  appointmentId: string,
): Promise<ConsultationNoteDetailData | null> {
  const trimmedAppointmentId = appointmentId.trim();
  if (!Types.ObjectId.isValid(trimmedAppointmentId)) {
    throw new AppError("Invalid appointment ID.", 400, "INVALID_APPOINTMENT_ID");
  }

  const appointment = await Appointment.findById(trimmedAppointmentId).select("operatorId");
  if (!appointment) {
    throw new AppError("Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
  }

  if (appointment.operatorId.toString() !== operatorId) {
    throw new AppError(
      "You do not have permission to view consultation notes for this appointment.",
      403,
      "FORBIDDEN",
    );
  }

  const doc = await ConsultationNote.findOne({
    appointmentId: new Types.ObjectId(trimmedAppointmentId),
    operatorId: new Types.ObjectId(operatorId),
  });
  if (!doc) {
    return null;
  }

  return hydrateConsultationNoteDetail(doc);
}

export async function getConsultationNoteByIdForOperator(
  operatorId: string,
  noteId: string,
): Promise<ConsultationNoteDetailData> {
  const trimmedId = noteId.trim();
  if (!Types.ObjectId.isValid(trimmedId)) {
    throw new AppError("Invalid consultation note ID.", 400, "INVALID_NOTE_ID");
  }

  const doc = await ConsultationNote.findById(trimmedId);
  if (!doc) {
    throw new AppError("Consultation note not found.", 404, "CONSULTATION_NOTE_NOT_FOUND");
  }

  if (doc.operatorId.toString() !== operatorId) {
    throw new AppError(
      "You do not have permission to view this consultation note.",
      403,
      "FORBIDDEN",
    );
  }

  return hydrateConsultationNoteDetail(doc);
}

export async function getConsultationNotePdfDataForOperator(
  operatorId: string,
  noteId: string,
): Promise<ConsultationNotePdfData> {
  const detail = await getConsultationNoteByIdForOperator(operatorId, noteId);
  return {
    ...detail,
    documentNumber: buildClinicalDocumentNumber("CS-NOTE", detail.note.id),
    generatedAt: new Date().toISOString(),
  };
}
