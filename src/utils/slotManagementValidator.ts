import {
  CONSULTATION_MODES,
  SLOT_STATUSES,
  type ConsultationMode,
} from "../types/booking";
import { AppError } from "./appError";
import { asRecord, readOptionalString } from "./commonValidator";
import { zonedDateTimeToUtc } from "./timezone";

const STRICT_TIME_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export interface UpdateSlotInput {
  startTime?: string;
  endTime?: string;
  timezone?: string;
  startAt?: Date;
  endAt?: Date;
  fee?: number;
  feeMinorUnits?: number;
  consultationModes?: ConsultationMode[];
  status?: "AVAILABLE" | "BLOCKED";
}

const ALLOWED_FIELDS = new Set([
  "startTime",
  "endTime",
  "timezone",
  "fee",
  "consultationModes",
  "status",
]);

function parseTime(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || !STRICT_TIME_REGEX.test(value)) {
    throw new AppError(`${fieldName} must use 24-hour HH:mm format.`, 400, "VALIDATION_ERROR");
  }
  return value;
}

function parseFee(value: unknown): { fee: number; feeMinorUnits: number } {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new AppError("fee must be a finite non-negative number.", 400, "VALIDATION_ERROR");
  }
  const scaled = value * 100;
  const minorUnits = Math.round(scaled);
  if (Math.abs(scaled - minorUnits) > 1e-8 || !Number.isSafeInteger(minorUnits)) {
    throw new AppError("fee cannot have more than 2 decimal places.", 400, "VALIDATION_ERROR");
  }
  return { fee: minorUnits / 100, feeMinorUnits: minorUnits };
}

export function validateUpdateSlotInput(body: unknown, slotDate: string): UpdateSlotInput {
  const record = asRecord(body);
  for (const key of Object.keys(record)) {
    if (!ALLOWED_FIELDS.has(key)) {
      throw new AppError(`Field "${key}" is not updatable.`, 400, "INVALID_UPDATE_FIELD");
    }
  }

  const result: UpdateSlotInput = {};
  const hasStartTime = record["startTime"] !== undefined;
  const hasEndTime = record["endTime"] !== undefined;
  const hasTimezone = record["timezone"] !== undefined;

  if (hasStartTime || hasEndTime || hasTimezone) {
    if (!(hasStartTime && hasEndTime && hasTimezone)) {
      throw new AppError(
        "startTime, endTime and timezone must be provided together when changing a slot's time.",
        400,
        "VALIDATION_ERROR",
      );
    }
    const startTime = parseTime(record["startTime"], "startTime");
    const endTime = parseTime(record["endTime"], "endTime");
    if (endTime <= startTime) {
      throw new AppError("endTime must be later than startTime.", 400, "VALIDATION_ERROR");
    }
    const timezone = readOptionalString(record, "timezone", 100) ?? "";
    const startAt = zonedDateTimeToUtc(slotDate, startTime, timezone);
    const endAt = zonedDateTimeToUtc(slotDate, endTime, timezone);
    if (endAt.getTime() <= startAt.getTime()) {
      throw new AppError(
        "endTime must resolve to a later instant than startTime in the specified timezone.",
        400,
        "VALIDATION_ERROR",
      );
    }
    result.startTime = startTime;
    result.endTime = endTime;
    result.timezone = timezone;
    result.startAt = startAt;
    result.endAt = endAt;
  }

  if (record["fee"] !== undefined) {
    const { fee, feeMinorUnits } = parseFee(record["fee"]);
    result.fee = fee;
    result.feeMinorUnits = feeMinorUnits;
  }

  if (record["consultationModes"] !== undefined) {
    const raw = record["consultationModes"];
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new AppError("consultationModes must be a non-empty array.", 400, "VALIDATION_ERROR");
    }
    const modes = new Set<ConsultationMode>();
    for (const mode of raw) {
      if (typeof mode !== "string" || !(CONSULTATION_MODES as readonly string[]).includes(mode)) {
        throw new AppError("Invalid consultation mode.", 400, "VALIDATION_ERROR");
      }
      modes.add(mode as ConsultationMode);
    }
    result.consultationModes = [...modes];
  }

  if (record["status"] !== undefined) {
    const status = record["status"];
    if (typeof status !== "string" || !["AVAILABLE", "BLOCKED"].includes(status)) {
      throw new AppError("status must be AVAILABLE or BLOCKED.", 400, "VALIDATION_ERROR");
    }
    if (!(SLOT_STATUSES as readonly string[]).includes(status)) {
      throw new AppError("Invalid slot status.", 400, "VALIDATION_ERROR");
    }
    result.status = status as "AVAILABLE" | "BLOCKED";
  }

  return result;
}
