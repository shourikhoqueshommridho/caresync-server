import { Types } from "mongoose";
import { Appointment } from "../models/Appointment";
import { DoctorProfessionalProfile } from "../models/DoctorProfessionalProfile";
import {
  Prescription,
  toSafePrescription,
  type PrescriptionDocument,
} from "../models/Prescription";
import { User } from "../models/User";
import type { PaginationMeta } from "../types/booking";
import type { PrescriptionDetailData } from "../types/clinical";
import { AppError } from "../utils/appError";
import {
  assertClinicalAppointmentEligible,
  validateCreatePrescriptionPayload,
} from "../utils/clinicalValidation";
import { buildPagination } from "../utils/pagination";

export interface PrescriptionListResponseData {
  prescriptions: PrescriptionDetailData[];
  pagination: PaginationMeta;
}

async function hydratePrescriptionDetail(
  doc: PrescriptionDocument,
): Promise<PrescriptionDetailData> {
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
    prescription: toSafePrescription(doc),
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

export async function createPrescription(
  operatorId: string,
  appointmentId: string,
  rawInput: unknown,
): Promise<PrescriptionDetailData> {
  const trimmedAppointmentId = appointmentId.trim();
  if (!Types.ObjectId.isValid(trimmedAppointmentId)) {
    throw new AppError("Invalid appointment ID.", 400, "INVALID_APPOINTMENT_ID");
  }

  const input = validateCreatePrescriptionPayload(rawInput);

  const appointment = await Appointment.findById(trimmedAppointmentId);
  if (!appointment) {
    throw new AppError("Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
  }

  assertClinicalAppointmentEligible(appointment, operatorId, "prescription");

  // Always derive operatorId and patientId from the persisted appointment record.
  const created = await Prescription.create({
    appointmentId: appointment._id,
    patientId: appointment.patientId,
    operatorId: appointment.operatorId,
    diagnosis: input.diagnosis,
    medicines: input.medicines,
    ...(input.additionalAdvice ? { additionalAdvice: input.additionalAdvice } : {}),
    prescribedAt: new Date(),
  });

  return hydratePrescriptionDetail(created);
}

export async function listOperatorPrescriptions(
  operatorId: string,
  options: { appointmentId?: string; page?: number; limit?: number } = {},
): Promise<PrescriptionListResponseData> {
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
    Prescription.find(filter)
      .sort({ prescribedAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit),
    Prescription.countDocuments(filter),
  ]);

  const prescriptions = await Promise.all(docs.map(hydratePrescriptionDetail));
  return {
    prescriptions,
    pagination: buildPagination(page, limit, total),
  };
}

export async function getPrescriptionByIdForOperator(
  operatorId: string,
  prescriptionId: string,
): Promise<PrescriptionDetailData> {
  const trimmedId = prescriptionId.trim();
  if (!Types.ObjectId.isValid(trimmedId)) {
    throw new AppError("Invalid prescription ID.", 400, "INVALID_PRESCRIPTION_ID");
  }

  const doc = await Prescription.findById(trimmedId);
  if (!doc) {
    throw new AppError("Prescription not found.", 404, "PRESCRIPTION_NOT_FOUND");
  }

  if (doc.operatorId.toString() !== operatorId) {
    throw new AppError(
      "You do not have permission to view this prescription.",
      403,
      "FORBIDDEN",
    );
  }

  return hydratePrescriptionDetail(doc);
}

export async function listPatientPrescriptions(
  patientId: string,
  page = 1,
  limit = 20,
): Promise<PrescriptionListResponseData> {
  const safePage = page > 0 ? page : 1;
  const safeLimit = limit > 0 ? Math.min(limit, 50) : 20;
  const skip = (safePage - 1) * safeLimit;
  const filter = { patientId: new Types.ObjectId(patientId) };

  const [docs, total] = await Promise.all([
    Prescription.find(filter)
      .sort({ prescribedAt: -1, _id: -1 })
      .skip(skip)
      .limit(safeLimit),
    Prescription.countDocuments(filter),
  ]);

  const prescriptions = await Promise.all(docs.map(hydratePrescriptionDetail));
  return {
    prescriptions,
    pagination: buildPagination(safePage, safeLimit, total),
  };
}
