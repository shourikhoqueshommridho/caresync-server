import { Types } from "mongoose";
import { AppError } from "./appError";

export function asRecord(
  value: unknown,
  message = "Request body must be a JSON object.",
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AppError(message, 400, "VALIDATION_ERROR");
  }
  return value as Record<string, unknown>;
}

export function readRequiredString(
  record: Record<string, unknown>,
  fieldName: string,
  maxLength = 500,
): string {
  const value = record[fieldName];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AppError(`Field "${fieldName}" is required.`, 400, "VALIDATION_ERROR");
  }
  if (value.trim().length > maxLength) {
    throw new AppError(
      `Field "${fieldName}" cannot exceed ${maxLength} characters.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  return value.trim();
}

export function readOptionalString(
  record: Record<string, unknown>,
  fieldName: string,
  maxLength = 500,
): string | undefined {
  const value = record[fieldName];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || value.length > maxLength) {
    throw new AppError(
      `Field "${fieldName}" must be a string of at most ${maxLength} characters.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  return value.trim();
}

export function readSingleQueryString(value: unknown, fieldName: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new AppError(
      `Query parameter "${fieldName}" must be a single string value.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  return value.trim();
}

export function parsePositiveInteger(
  rawValue: string | undefined,
  fieldName: string,
  fallback: number,
  maxValue?: number,
): number {
  if (rawValue === undefined || rawValue.length === 0) {
    return fallback;
  }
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

export function validateObjectIdString(value: unknown, label: string, code: string): string {
  if (typeof value !== "string" || value.trim().length === 0 || !Types.ObjectId.isValid(value.trim())) {
    throw new AppError(`Invalid ${label} format.`, 400, code);
  }
  return value.trim();
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function assertOptionalHttpUrl(value: string | undefined, fieldName: string): void {
  if (value === undefined || value.length === 0) {
    return;
  }
  if (!isValidHttpUrl(value)) {
    throw new AppError(
      `Field "${fieldName}" must be a valid http(s) URL.`,
      400,
      "VALIDATION_ERROR",
    );
  }
}

/** Lowercase, hyphen-separated slug. Only ASCII alphanumerics are accepted. */
export function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export function isValidSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}
