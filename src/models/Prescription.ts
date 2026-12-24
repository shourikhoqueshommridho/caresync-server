import { Schema, model, type HydratedDocument, type Types } from "mongoose";
import {
  MAX_PRESCRIPTION_MEDICINES,
  type PrescriptionMedicine,
  type SafePrescription,
} from "../types/clinical";

export interface IPrescription {
  appointmentId: Types.ObjectId;
  patientId: Types.ObjectId;
  operatorId: Types.ObjectId;
  diagnosis: string;
  medicines: PrescriptionMedicine[];
  additionalAdvice?: string;
  prescribedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type PrescriptionDocument = HydratedDocument<IPrescription>;

const medicineSchema = new Schema<PrescriptionMedicine>(
  {
    name: {
      type: String,
      required: [true, "Medicine name is required."],
      trim: true,
      maxlength: [150, "Medicine name cannot exceed 150 characters."],
    },
    dosage: {
      type: String,
      required: [true, "Dosage is required."],
      trim: true,
      maxlength: [100, "Dosage cannot exceed 100 characters."],
    },
    frequency: {
      type: String,
      required: [true, "Frequency is required."],
      trim: true,
      maxlength: [100, "Frequency cannot exceed 100 characters."],
    },
    duration: {
      type: String,
      required: [true, "Duration is required."],
      trim: true,
      maxlength: [100, "Duration cannot exceed 100 characters."],
    },
    instructions: {
      type: String,
      trim: true,
      maxlength: [300, "Instructions cannot exceed 300 characters."],
    },
  },
  { _id: false },
);

const prescriptionSchema = new Schema<IPrescription>(
  {
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      required: [true, "Appointment ID is required."],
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
    diagnosis: {
      type: String,
      required: [true, "Diagnosis is required."],
      trim: true,
      minlength: [2, "Diagnosis must be at least 2 characters."],
      maxlength: [500, "Diagnosis cannot exceed 500 characters."],
    },
    medicines: {
      type: [medicineSchema],
      required: [true, "At least one medicine is required."],
      validate: {
        validator: (value: PrescriptionMedicine[]) =>
          Array.isArray(value) &&
          value.length >= 1 &&
          value.length <= MAX_PRESCRIPTION_MEDICINES,
        message: `Prescription must include between 1 and ${MAX_PRESCRIPTION_MEDICINES} medicines.`,
      },
    },
    additionalAdvice: {
      type: String,
      trim: true,
      maxlength: [1500, "Additional advice cannot exceed 1500 characters."],
    },
    prescribedAt: {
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

prescriptionSchema.index({ operatorId: 1, prescribedAt: -1 });
prescriptionSchema.index({ patientId: 1, prescribedAt: -1 });

export const Prescription = model<IPrescription>("Prescription", prescriptionSchema);

export function toSafePrescription(doc: PrescriptionDocument): SafePrescription {
  return {
    id: (doc._id as Types.ObjectId).toString(),
    appointmentId: doc.appointmentId.toString(),
    patientId: doc.patientId.toString(),
    operatorId: doc.operatorId.toString(),
    diagnosis: doc.diagnosis,
    medicines: doc.medicines.map((med) => ({
      name: med.name,
      dosage: med.dosage,
      frequency: med.frequency,
      duration: med.duration,
      ...(med.instructions ? { instructions: med.instructions } : {}),
    })),
    ...(doc.additionalAdvice ? { additionalAdvice: doc.additionalAdvice } : {}),
    prescribedAt: doc.prescribedAt.toISOString(),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}
