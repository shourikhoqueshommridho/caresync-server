import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "../types/booking";
import type { UpdateProfileInput } from "../types/profile";
import type { UserRole } from "../types/auth";
import { AppError } from "./appError";
import {
  asRecord,
  assertOptionalHttpUrl,
  readOptionalString,
  validateObjectIdString,
} from "./commonValidator";

const OPERATOR_ONLY_FIELDS = new Set([
  "departmentId",
  "specialties",
  "consultationFee",
  "consultationCurrency",
]);
const ALLOWED_FIELDS = new Set([
  "name",
  "phone",
  "bio",
  "location",
  "avatarUrl",
  ...OPERATOR_ONLY_FIELDS,
]);

function parseFee(rawFee: unknown): number {
  if (typeof rawFee !== "number" || !Number.isFinite(rawFee) || rawFee < 0) {
    throw new AppError("consultationFee must be a finite non-negative number.", 400, "VALIDATION_ERROR");
  }
  const scaled = rawFee * 100;
  const minorUnits = Math.round(scaled);
  if (Math.abs(scaled - minorUnits) > 1e-8 || !Number.isSafeInteger(minorUnits)) {
    throw new AppError("consultationFee cannot have more than 2 decimal places.", 400, "VALIDATION_ERROR");
  }
  return minorUnits;
}

export function validateUpdateProfileInput(body: unknown, role: UserRole): UpdateProfileInput {
  const record = asRecord(body);

  for (const key of Object.keys(record)) {
    if (!ALLOWED_FIELDS.has(key)) {
      throw new AppError(`Field "${key}" is not updatable through the profile API.`, 400, "MASS_ASSIGNMENT_BLOCKED");
    }
    if (role !== "OPERATOR" && OPERATOR_ONLY_FIELDS.has(key)) {
      throw new AppError(`Field "${key}" is only available to operators.`, 403, "FORBIDDEN");
    }
  }

  const result: UpdateProfileInput = {};

  if (record["name"] !== undefined) {
    const name = readOptionalString(record, "name", 100) ?? "";
    if (name.length < 2) {
      throw new AppError("name must be at least 2 characters.", 400, "VALIDATION_ERROR");
    }
    result.name = name;
  }
  if (record["phone"] !== undefined) {
    const phone = readOptionalString(record, "phone", 30);
    if (phone !== undefined) {
      result.phone = phone;
    }
  }
  if (record["bio"] !== undefined) {
    const bio = readOptionalString(record, "bio", 1000);
    if (bio !== undefined) {
      result.bio = bio;
    }
  }
  if (record["location"] !== undefined) {
    const location = readOptionalString(record, "location", 150);
    if (location !== undefined) {
      result.location = location;
    }
  }
  if (record["avatarUrl"] !== undefined) {
    const avatarUrl = readOptionalString(record, "avatarUrl", 500);
    assertOptionalHttpUrl(avatarUrl, "avatarUrl");
    if (avatarUrl !== undefined) {
      result.avatarUrl = avatarUrl;
    }
  }
  if (record["departmentId"] !== undefined) {
    result.departmentId = validateObjectIdString(
      record["departmentId"],
      "Department ID",
      "INVALID_DEPARTMENT_ID",
    );
  }
  if (record["specialties"] !== undefined) {
    const raw = record["specialties"];
    if (!Array.isArray(raw) || raw.length > 20 || raw.some((item) => typeof item !== "string" || item.trim().length === 0 || item.length > 80)) {
      throw new AppError("specialties must be an array of up to 20 non-empty strings.", 400, "VALIDATION_ERROR");
    }
    result.specialties = (raw as string[]).map((item) => item.trim());
  }
  if (record["consultationFee"] !== undefined) {
    result.consultationFeeMinorUnits = parseFee(record["consultationFee"]);
  }
  if (record["consultationCurrency"] !== undefined) {
    const rawCurrency = record["consultationCurrency"];
    if (typeof rawCurrency !== "string" || !(SUPPORTED_CURRENCIES as readonly string[]).includes(rawCurrency.toUpperCase())) {
      throw new AppError("Unsupported consultation currency.", 400, "UNSUPPORTED_CURRENCY");
    }
    result.consultationCurrency = rawCurrency.toUpperCase() as SupportedCurrency;
  }

  return result;
}
