import { Schema, model, type HydratedDocument, type Types } from "mongoose";
import {
  CONSULTATION_MODES,
  SLOT_STATUSES,
  SUPPORTED_CURRENCIES,
  type ConsultationMode,
  type SafeSlot,
  type SlotStatus,
  type SupportedCurrency,
} from "../types/booking";

const STRICT_TIME_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export interface ISlot {
  operatorId: Types.ObjectId;
  date: string; // YYYY-MM-DD in slot timezone
  startTime: string; // HH:mm (24h) in slot timezone
  endTime: string; // HH:mm (24h) in slot timezone
  timezone: string; // IANA timezone (e.g. "Asia/Dhaka", "UTC")
  startAt: Date; // Canonical UTC start instant
  endAt: Date; // Canonical UTC end instant
  consultationModes: ConsultationMode[];
  fee: number; // Major currency unit (max 2 decimals)
  feeMinorUnits: number; // Integer minor units (cents/paisa)
  currency: SupportedCurrency;
  status: SlotStatus;
  reservationToken?: string;
  reservedAt?: Date;
  reservationExpiresAt?: Date;
  // Fencing token of the schedule-lock holder that created this slot. Used to
  // identify and compensate a slot written by a stale (fenced-out) owner.
  // Optional so pre-existing/legacy slots remain valid.
  scheduleFence?: number;
  createdAt: Date;
  updatedAt: Date;
}

export type SlotDocument = HydratedDocument<ISlot>;

const slotSchema = new Schema<ISlot>(
  {
    operatorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Operator ID is required."],
      index: true,
    },
    date: {
      type: String,
      required: [true, "Slot date is required."],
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
    consultationModes: {
      type: [String],
      enum: CONSULTATION_MODES,
      required: [true, "At least one consultation mode is required."],
      validate: {
        validator: (modes: string[]) => Array.isArray(modes) && modes.length > 0,
        message: "At least one consultation mode must be provided.",
      },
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
      enum: SLOT_STATUSES,
      default: "AVAILABLE",
      required: true,
      index: true,
    },
    reservationToken: {
      type: String,
      select: false,
    },
    reservedAt: {
      type: Date,
    },
    reservationExpiresAt: {
      type: Date,
      index: true,
    },
    scheduleFence: {
      type: Number,
      min: [0, "Schedule fence cannot be negative."],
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

// Prevent duplicate exact intervals for the same operator on the same date.
// Overlapping intervals are serialized via SlotScheduleLock in slotService.
slotSchema.index(
  { operatorId: 1, date: 1, startTime: 1, endTime: 1 },
  { unique: true },
);
slotSchema.index({ operatorId: 1, date: 1, status: 1 });
slotSchema.index({ status: 1, reservationExpiresAt: 1 });

export const Slot = model<ISlot>("Slot", slotSchema);

export function toSafeSlot(slot: SlotDocument): SafeSlot {
  const safeSlot: SafeSlot = {
    id: (slot._id as Types.ObjectId).toString(),
    operatorId: slot.operatorId.toString(),
    date: slot.date,
    startTime: slot.startTime,
    endTime: slot.endTime,
    timezone: slot.timezone,
    startAt: slot.startAt.toISOString(),
    endAt: slot.endAt.toISOString(),
    consultationModes: [...slot.consultationModes],
    fee: slot.fee,
    feeMinorUnits: slot.feeMinorUnits,
    currency: slot.currency,
    status: slot.status,
    createdAt: slot.createdAt.toISOString(),
    updatedAt: slot.updatedAt.toISOString(),
  };

  if (slot.status === "RESERVED" && slot.reservationExpiresAt) {
    safeSlot.reservationExpiresAt = slot.reservationExpiresAt.toISOString();
  }

  return safeSlot;
}
