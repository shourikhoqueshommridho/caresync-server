import { Schema, model, type HydratedDocument, type Types } from "mongoose";
import {
  APPOINTMENT_STATUSES,
  CONSULTATION_MODES,
  PAYMENT_STATUSES,
  SUPPORTED_CURRENCIES,
  type AppointmentStatus,
  type ConsultationMode,
  type PaymentStatus,
  type SafeAppointment,
  type SupportedCurrency,
} from "../types/booking";

const STRICT_TIME_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export interface IAppointment {
  patientId: Types.ObjectId;
  operatorId: Types.ObjectId;
  slotId: Types.ObjectId;
  consultationMode: ConsultationMode;
  consultationModes?: ConsultationMode[];
  date: string; // YYYY-MM-DD in slot timezone
  startTime: string; // HH:mm (24h) in slot timezone
  endTime: string; // HH:mm (24h) in slot timezone
  timezone: string; // IANA timezone copied from Slot
  startAt: Date; // Canonical UTC start instant
  endAt: Date; // Canonical UTC end instant
  patientName: string;
  patientEmail: string;
  patientPhone: string;
  reason: string;
  fee: number;
  feeMinorUnits: number;
  currency: SupportedCurrency;
  status: AppointmentStatus;
  paymentStatus: PaymentStatus;
  reservationToken: string;
  reservationExpiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type AppointmentDocument = HydratedDocument<IAppointment>;

const appointmentSchema = new Schema<IAppointment>(
  {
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
    slotId: {
      type: Schema.Types.ObjectId,
      ref: "Slot",
      required: [true, "Slot ID is required."],
    },
    consultationMode: {
      type: String,
      enum: CONSULTATION_MODES,
      required: [true, "Consultation mode is required."],
    },
    consultationModes: {
      type: [String],
      enum: CONSULTATION_MODES,
      default: undefined,
      validate: {
        validator: (value: string[] | undefined) =>
          value === undefined || value.length > 0,
        message: "consultationModes must contain at least one mode when provided.",
      },
    },
    date: {
      type: String,
      required: [true, "Appointment date is required."],
      match: [/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format."],
      index: true,
    },
    startTime: {
      type: String,
      required: [true, "Start time is required."],
      match: [STRICT_TIME_REGEX, "Start time must use 24-hour HH:mm format."],
    },
    endTime: {
      type: String,
      required: [true, "End time is required."],
      match: [STRICT_TIME_REGEX, "End time must use 24-hour HH:mm format."],
    },
    timezone: {
      type: String,
      required: [true, "IANA timezone is required."],
      trim: true,
    },
    startAt: {
      type: Date,
      required: [true, "Canonical UTC startAt timestamp is required."],
      index: true,
    },
    endAt: {
      type: Date,
      required: [true, "Canonical UTC endAt timestamp is required."],
    },
    patientName: {
      type: String,
      required: [true, "Patient name is required."],
      trim: true,
      minlength: [2, "Patient name must be at least 2 characters."],
      maxlength: [100, "Patient name cannot exceed 100 characters."],
    },
    patientEmail: {
      type: String,
      required: [true, "Patient email is required."],
      lowercase: true,
      trim: true,
    },
    patientPhone: {
      type: String,
      required: [true, "Patient phone number is required."],
      trim: true,
      minlength: [7, "Patient phone number is too short."],
      maxlength: [30, "Patient phone number is too long."],
    },
    reason: {
      type: String,
      required: [true, "Reason for visit is required."],
      trim: true,
      minlength: [10, "Reason for visit must be at least 10 characters."],
      maxlength: [1000, "Reason for visit cannot exceed 1000 characters."],
    },
    fee: {
      type: Number,
      required: [true, "Consultation fee is required."],
      min: [0, "Fee cannot be negative."],
    },
    feeMinorUnits: {
      type: Number,
      required: [true, "Consultation fee in minor units is required."],
      min: [0, "Fee in minor units cannot be negative."],
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: "feeMinorUnits must be an integer.",
      },
    },
    currency: {
      type: String,
      enum: SUPPORTED_CURRENCIES,
      required: true,
      uppercase: true,
      trim: true,
      default: "BDT",
    },
    status: {
      type: String,
      enum: APPOINTMENT_STATUSES,
      default: "PENDING_PAYMENT",
      required: true,
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "UNPAID",
      required: true,
      index: true,
    },
    reservationToken: {
      type: String,
      required: [true, "Reservation token is required."],
      select: false,
    },
    reservationExpiresAt: {
      type: Date,
      index: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["__v"];
        delete ret["reservationToken"];
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["__v"];
        delete ret["reservationToken"];
        return ret;
      },
    },
  },
);

// Prevent double-booking the same slot across active appointment states.
// CANCELLED and EXPIRED appointments do not block the slot from being rebooked.
appointmentSchema.index(
  { slotId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ["PENDING_PAYMENT", "CONFIRMED", "IN_PROGRESS", "COMPLETED"] },
    },
  },
);

appointmentSchema.index({ status: 1, reservationExpiresAt: 1 });
appointmentSchema.index({ operatorId: 1, date: 1, status: 1 });
appointmentSchema.index({ patientId: 1, createdAt: -1 });

export const Appointment = model<IAppointment>("Appointment", appointmentSchema);

export function toSafeAppointment(appointment: AppointmentDocument): SafeAppointment {
  const safeAppointment: SafeAppointment = {
    id: (appointment._id as Types.ObjectId).toString(),
    patientId: appointment.patientId.toString(),
    operatorId: appointment.operatorId.toString(),
    slotId: appointment.slotId.toString(),
    consultationMode: appointment.consultationMode,
    consultationModes:
      appointment.consultationModes && appointment.consultationModes.length > 0
        ? [...appointment.consultationModes]
        : [appointment.consultationMode],
    date: appointment.date,
    startTime: appointment.startTime,
    endTime: appointment.endTime,
    timezone: appointment.timezone,
    startAt: appointment.startAt.toISOString(),
    endAt: appointment.endAt.toISOString(),
    patientName: appointment.patientName,
    patientEmail: appointment.patientEmail,
    patientPhone: appointment.patientPhone,
    reason: appointment.reason,
    fee: appointment.fee,
    feeMinorUnits: appointment.feeMinorUnits,
    currency: appointment.currency,
    status: appointment.status,
    paymentStatus: appointment.paymentStatus,
    createdAt: appointment.createdAt.toISOString(),
    updatedAt: appointment.updatedAt.toISOString(),
  };

  if (
    appointment.status === "PENDING_PAYMENT" &&
    appointment.reservationExpiresAt
  ) {
    safeAppointment.reservationExpiresAt =
      appointment.reservationExpiresAt.toISOString();
  }

  return safeAppointment;
}
