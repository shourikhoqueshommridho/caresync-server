import { Schema, model, type HydratedDocument, type Types } from "mongoose";
import type { SafeConsultationNote } from "../types/clinical";

export interface IConsultationNote {
  appointmentId: Types.ObjectId;
  patientId: Types.ObjectId;
  operatorId: Types.ObjectId;
  chiefComplaint: string;
  symptoms: string;
  clinicalObservations: string;
  diagnosis: string;
  treatmentPlan: string;
  followUpInstructions: string;
  additionalNotes?: string;
  consultationDate: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type ConsultationNoteDocument = HydratedDocument<IConsultationNote>;

const consultationNoteSchema = new Schema<IConsultationNote>(
  {
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      required: [true, "Appointment ID is required."],
      unique: true,
      index: true,
    },
    patientId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Patient ID is required."],
      index: true,
    },
    operatorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Operator ID is required."],
      index: true,
    },
    chiefComplaint: {
      type: String,
      required: [true, "Chief complaint is required."],
      trim: true,
      minlength: [2, "Chief complaint must be at least 2 characters."],
      maxlength: [500, "Chief complaint cannot exceed 500 characters."],
    },
    symptoms: {
      type: String,
      required: [true, "Symptoms are required."],
      trim: true,
      minlength: [2, "Symptoms must be at least 2 characters."],
      maxlength: [1500, "Symptoms cannot exceed 1500 characters."],
    },
    clinicalObservations: {
      type: String,
      required: [true, "Clinical observations are required."],
      trim: true,
      minlength: [2, "Clinical observations must be at least 2 characters."],
      maxlength: [2500, "Clinical observations cannot exceed 2500 characters."],
    },
    diagnosis: {
      type: String,
      required: [true, "Diagnosis is required."],
      trim: true,
      minlength: [2, "Diagnosis must be at least 2 characters."],
      maxlength: [1000, "Diagnosis cannot exceed 1000 characters."],
    },
    treatmentPlan: {
      type: String,
      required: [true, "Treatment plan is required."],
      trim: true,
      minlength: [2, "Treatment plan must be at least 2 characters."],
      maxlength: [2500, "Treatment plan cannot exceed 2500 characters."],
    },
    followUpInstructions: {
      type: String,
      required: [true, "Follow-up instructions are required."],
      trim: true,
      minlength: [2, "Follow-up instructions must be at least 2 characters."],
      maxlength: [1500, "Follow-up instructions cannot exceed 1500 characters."],
    },
    additionalNotes: {
      type: String,
      trim: true,
      maxlength: [2000, "Additional notes cannot exceed 2000 characters."],
    },
    consultationDate: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["__v"];
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["__v"];
        return ret;
      },
    },
  },
);

consultationNoteSchema.index({ operatorId: 1, consultationDate: -1 });
consultationNoteSchema.index({ patientId: 1, consultationDate: -1 });

export const ConsultationNote = model<IConsultationNote>(
  "ConsultationNote",
  consultationNoteSchema,
);

export function toSafeConsultationNote(
  doc: ConsultationNoteDocument,
): SafeConsultationNote {
  return {
    id: (doc._id as Types.ObjectId).toString(),
    appointmentId: doc.appointmentId.toString(),
    patientId: doc.patientId.toString(),
    operatorId: doc.operatorId.toString(),
    chiefComplaint: doc.chiefComplaint,
    symptoms: doc.symptoms,
    clinicalObservations: doc.clinicalObservations,
    diagnosis: doc.diagnosis,
    treatmentPlan: doc.treatmentPlan,
    followUpInstructions: doc.followUpInstructions,
    ...(doc.additionalNotes ? { additionalNotes: doc.additionalNotes } : {}),
    consultationDate: doc.consultationDate.toISOString(),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}
