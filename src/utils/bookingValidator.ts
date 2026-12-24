import { Types } from "mongoose";
import {
  APPOINTMENT_STATUSES,
  CONSULTATION_MODES,
  SLOT_STATUSES,
  SUPPORTED_CURRENCIES,
  TRANSITIONABLE_APPOINTMENT_STATUSES,
  type AppointmentListQuery,
  type AppointmentStatus,
  type ConsultationMode,
  type CreateAppointmentInput,
  type CreateSlotInput,
  type SlotListQuery,
  type SlotStatus,
  type SupportedCurrency,
  type TransitionAppointmentStatusInput,
  type TransitionableAppointmentStatus,
} from "../types/booking";
import { AppError } from "./appError";
import { normalizeConsultationModes } from "./consultationPricing";
import { assertValidIanaTimezone, zonedDateTimeToUtc } from "./timezone";

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

function asRecord(
  value: unknown,
  message = "Request body must be a JSON object.",
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AppError(message, 400, "VALIDATION_ERROR");
  }
  return value as Record<string, unknown>;
}

function readRequiredString(record: Record<string, unknown>, fieldName: string): string {
  const value = record[fieldName];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AppError(`Field "${fieldName}" is required.`, 400, "VALIDATION_ERROR");
  }
  return value.trim();
}

function readSingleQueryString(value: unknown, fieldName: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new AppError(
      `Query parameter "${fieldName}" must be a single string value.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parsePositiveInteger(
  rawValue: string | undefined,
  fieldName: string,
  fallback: number,
  maxValue?: number,
): number {
  if (rawValue === undefined) return fallback;
  if (!/^\d+$/.test(rawValue)) {
    throw new AppError(
      `Query parameter "${fieldName}" must be a positive integer.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  const parsed = Number.parseInt(rawValue, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new AppError(
      `Query parameter "${fieldName}" must be at least 1.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  if (maxValue !== undefined && parsed > maxValue) {
    throw new AppError(
      `Query parameter "${fieldName}" cannot exceed ${maxValue}.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  return parsed;
}

function assertValidObjectId(value: string, fieldName: string, errorCode: string): string {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName} format.`, 400, errorCode);
  }
  return value;
}

function assertValidDate(dateString: string): string {
  if (!DATE_REGEX.test(dateString)) {
    throw new AppError("Date must use YYYY-MM-DD format.", 400, "VALIDATION_ERROR");
  }
  const parsed = new Date(`${dateString}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateString) {
    throw new AppError("Provided date is not a valid calendar date.", 400, "VALIDATION_ERROR");
  }
  return dateString;
}

function assertValidTime(timeString: string, fieldName: string): string {
  if (!TIME_REGEX.test(timeString)) {
    throw new AppError(`${fieldName} must use 24-hour HH:mm format.`, 400, "VALIDATION_ERROR");
  }
  return timeString;
}

function isConsultationMode(value: string): value is ConsultationMode {
  return (CONSULTATION_MODES as readonly string[]).includes(value);
}

function isSupportedCurrency(value: string): value is SupportedCurrency {
  return (SUPPORTED_CURRENCIES as readonly string[]).includes(value);
}

function isSlotStatus(value: string): value is SlotStatus {
  return (SLOT_STATUSES as readonly string[]).includes(value);
}

function isAppointmentStatus(value: string): value is AppointmentStatus {
  return (APPOINTMENT_STATUSES as readonly string[]).includes(value);
}

function validateFee(rawFee: unknown): { fee: number; feeMinorUnits: number } {
  if (typeof rawFee !== "number" || !Number.isFinite(rawFee) || rawFee < 0) {
    throw new AppError(
      'Field "fee" must be a finite non-negative number.',
      400,
      "VALIDATION_ERROR",
    );
  }

  const scaled = rawFee * 100;
  const minorUnits = Math.round(scaled);
  if (Math.abs(scaled - minorUnits) > 1e-8) {
    throw new AppError(
      'Field "fee" cannot have more than 2 decimal places.',
      400,
      "VALIDATION_ERROR",
    );
  }

  if (!Number.isSafeInteger(minorUnits)) {
    throw new AppError('Field "fee" exceeds the maximum allowed amount.', 400, "VALIDATION_ERROR");
  }

  return {
    fee: minorUnits / 100,
    feeMinorUnits: minorUnits,
  };
}

export function validateObjectIdParam(rawId: unknown, label: string, code: string): string {
  if (typeof rawId !== "string" || rawId.trim().length === 0) {
    throw new AppError(`${label} is required.`, 400, code);
  }
  return assertValidObjectId(rawId.trim(), label.toLowerCase(), code);
}

export function validateCreateSlotInput(body: unknown): CreateSlotInput {
  const record = asRecord(body);
  const date = assertValidDate(readRequiredString(record, "date"));
  const startTime = assertValidTime(readRequiredString(record, "startTime"), "startTime");
  const endTime = assertValidTime(readRequiredString(record, "endTime"), "endTime");
  const timezone = assertValidIanaTimezone(readRequiredString(record, "timezone"));

  if (endTime <= startTime) {
    throw new AppError("endTime must be later than startTime.", 400, "VALIDATION_ERROR");
  }

  const startAt = zonedDateTimeToUtc(date, startTime, timezone);
  const endAt = zonedDateTimeToUtc(date, endTime, timezone);

  if (endAt.getTime() <= startAt.getTime()) {
    throw new AppError(
      "endTime must resolve to a later instant than startTime in the specified timezone.",
      400,
      "VALIDATION_ERROR",
    );
  }

  if (startAt.getTime() <= Date.now()) {
    throw new AppError(
      "Cannot create a slot in the past.",
      400,
      "PAST_SLOT_NOT_ALLOWED",
    );
  }

  const rawModes = record["consultationModes"];
  if (!Array.isArray(rawModes) || rawModes.length === 0) {
    throw new AppError(
      `Field "consultationModes" must be a non-empty array containing: ${CONSULTATION_MODES.join(", ")}.`,
      400,
      "VALIDATION_ERROR",
    );
  }

  const uniqueModes = new Set<ConsultationMode>();
  for (const mode of rawModes) {
    if (typeof mode !== "string" || !isConsultationMode(mode)) {
      throw new AppError(
        `Invalid consultation mode. Allowed values: ${CONSULTATION_MODES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    uniqueModes.add(mode);
  }

  const { fee, feeMinorUnits } = validateFee(record["fee"]);

  const rawCurrency = record["currency"];
  let currency: SupportedCurrency = "BDT";
  if (rawCurrency !== undefined) {
    if (typeof rawCurrency !== "string") {
      throw new AppError(
        'Field "currency" must be "BDT" for new slots.',
        400,
        "VALIDATION_ERROR",
      );
    }
    const normalized = rawCurrency.trim().toUpperCase();
    if (!isSupportedCurrency(normalized) || normalized !== "BDT") {
      throw new AppError(
        `New slots must use BDT currency for SSLCommerz checkout (received "${normalized || rawCurrency}").`,
        400,
        "UNSUPPORTED_CURRENCY",
      );
    }
    currency = normalized;
  }

  return {
    date,
    startTime,
    endTime,
    timezone,
    startAt,
    endAt,
    consultationModes: Array.from(uniqueModes),
    fee,
    feeMinorUnits,
    currency,
  };
}

export function validateSlotListQuery(query: unknown): SlotListQuery {
  const record =
    typeof query === "object" && query !== null ? (query as Record<string, unknown>) : {};

  const page = parsePositiveInteger(
    readSingleQueryString(record["page"], "page"),
    "page",
    DEFAULT_PAGE,
  );
  const limit = parsePositiveInteger(
    readSingleQueryString(record["limit"], "limit"),
    "limit",
    DEFAULT_LIMIT,
    MAX_LIMIT,
  );
  const rawOperatorId = readSingleQueryString(record["operatorId"], "operatorId");
  const rawDate = readSingleQueryString(record["date"], "date");
  const rawStatus = readSingleQueryString(record["status"], "status");

  const result: SlotListQuery = { page, limit };

  if (rawOperatorId !== undefined) {
    result.operatorId = assertValidObjectId(
      rawOperatorId,
      "operatorId",
      "INVALID_OPERATOR_ID",
    );
  }

  if (rawDate !== undefined) {
    result.date = assertValidDate(rawDate);
  }

  if (rawStatus !== undefined) {
    const normalized = rawStatus.toUpperCase();
    if (!isSlotStatus(normalized)) {
      throw new AppError(
        `Query parameter "status" must be one of: ${SLOT_STATUSES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    result.status = normalized;
  }

  return result;
}

export function validateCreateAppointmentInput(body: unknown): CreateAppointmentInput {
  const record = asRecord(body);

  const operatorId = assertValidObjectId(
    readRequiredString(record, "operatorId"),
    "operatorId",
    "INVALID_OPERATOR_ID",
  );
  const slotId = assertValidObjectId(
    readRequiredString(record, "slotId"),
    "slotId",
    "INVALID_SLOT_ID",
  );

  const rawModes = record["consultationModes"];
  let consultationModes: ConsultationMode[];
  if (rawModes !== undefined) {
    if (!Array.isArray(rawModes) || rawModes.length === 0) {
      throw new AppError(
        `Field "consultationModes" must be a non-empty array containing: ${CONSULTATION_MODES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    consultationModes = normalizeConsultationModes(rawModes as string[]);
  } else {
    const rawMode = readRequiredString(record, "consultationMode");
    if (!isConsultationMode(rawMode)) {
      throw new AppError(
        `Invalid consultationMode. Allowed values: ${CONSULTATION_MODES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    consultationModes = [rawMode];
  }
  const primaryMode = consultationModes[0]!;

  const date = assertValidDate(readRequiredString(record, "date"));
  const startTime = assertValidTime(readRequiredString(record, "startTime"), "startTime");

  const patientName = readRequiredString(record, "patientName");
  if (patientName.length < 2 || patientName.length > 100) {
    throw new AppError(
      "patientName must be between 2 and 100 characters.",
      400,
      "VALIDATION_ERROR",
    );
  }

  const patientEmail = readRequiredString(record, "patientEmail").toLowerCase();
  if (!EMAIL_REGEX.test(patientEmail)) {
    throw new AppError("patientEmail must be a valid email address.", 400, "VALIDATION_ERROR");
  }

  const patientPhone = readRequiredString(record, "patientPhone");
  const phoneDigits = patientPhone.replace(/\D/g, "");
  if (phoneDigits.length < 7 || patientPhone.length > 30) {
    throw new AppError("patientPhone must be a valid phone number.", 400, "VALIDATION_ERROR");
  }

  const reason = readRequiredString(record, "reason");
  if (reason.length < 10 || reason.length > 1000) {
    throw new AppError(
      "reason must be between 10 and 1000 characters.",
      400,
      "VALIDATION_ERROR",
    );
  }

  return {
    operatorId,
    slotId,
    consultationMode: primaryMode,
    consultationModes,
    date,
    startTime,
    patientName,
    patientEmail,
    patientPhone,
    reason,
  };
}

export function validateAppointmentListQuery(query: unknown): AppointmentListQuery {
  const record =
    typeof query === "object" && query !== null ? (query as Record<string, unknown>) : {};

  const page = parsePositiveInteger(
    readSingleQueryString(record["page"], "page"),
    "page",
    DEFAULT_PAGE,
  );
  const limit = parsePositiveInteger(
    readSingleQueryString(record["limit"], "limit"),
    "limit",
    DEFAULT_LIMIT,
    MAX_LIMIT,
  );
  const rawStatus = readSingleQueryString(record["status"], "status");
  const rawDate = readSingleQueryString(record["date"], "date");

  const result: AppointmentListQuery = { page, limit };

  if (rawStatus !== undefined) {
    const normalized = rawStatus.toUpperCase();
    if (!isAppointmentStatus(normalized)) {
      throw new AppError(
        `Query parameter "status" must be one of: ${APPOINTMENT_STATUSES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    result.status = normalized;
  }

  if (rawDate !== undefined) {
    result.date = assertValidDate(rawDate);
  }

  return result;
}

function isTransitionableAppointmentStatus(
  value: string,
): value is TransitionableAppointmentStatus {
  return (TRANSITIONABLE_APPOINTMENT_STATUSES as readonly string[]).includes(value);
}

export function validateTransitionAppointmentStatusInput(
  body: unknown,
): TransitionAppointmentStatusInput {
  const record = asRecord(body);
  const rawStatus = readRequiredString(record, "status").toUpperCase();

  if (!isTransitionableAppointmentStatus(rawStatus)) {
    throw new AppError(
      `Invalid target appointment status. Allowed values: ${TRANSITIONABLE_APPOINTMENT_STATUSES.join(", ")}.`,
      400,
      "VALIDATION_ERROR",
    );
  }

  return { status: rawStatus };
}
