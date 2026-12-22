import { Types } from "mongoose";
import type { OperatorListQuery } from "../types/admin";
import {
  OPERATOR_APPROVAL_STATUSES,
  type OperatorApprovalStatus,
} from "../types/auth";
import { AppError } from "./appError";

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;
const MAX_SEARCH_LENGTH = 100;

function readSingleQueryString(value: unknown, fieldName: string): string | undefined {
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

function parsePositiveInteger(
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

function isOperatorApprovalStatus(value: string): value is OperatorApprovalStatus {
  return (OPERATOR_APPROVAL_STATUSES as readonly string[]).includes(value);
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function validateOperatorListQuery(query: unknown): OperatorListQuery {
  const record =
    typeof query === "object" && query !== null
      ? (query as Record<string, unknown>)
      : {};

  const rawPage = readSingleQueryString(record["page"], "page");
  const rawLimit = readSingleQueryString(record["limit"], "limit");
  const rawSearch = readSingleQueryString(record["search"], "search");
  const rawStatus = readSingleQueryString(record["status"], "status");

  const page = parsePositiveInteger(rawPage, "page", DEFAULT_PAGE);
  const limit = parsePositiveInteger(rawLimit, "limit", DEFAULT_LIMIT, MAX_LIMIT);

  const result: OperatorListQuery = {
    page,
    limit,
  };

  if (rawSearch !== undefined && rawSearch.length > 0) {
    if (rawSearch.length > MAX_SEARCH_LENGTH) {
      throw new AppError(
        `Query parameter "search" cannot exceed ${MAX_SEARCH_LENGTH} characters.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    result.search = rawSearch;
  }

  if (rawStatus !== undefined && rawStatus.length > 0) {
    const normalizedStatus = rawStatus.toUpperCase();
    if (!isOperatorApprovalStatus(normalizedStatus)) {
      throw new AppError(
        `Query parameter "status" must be one of: ${OPERATOR_APPROVAL_STATUSES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    result.status = normalizedStatus;
  }

  return result;
}

export function validateOperatorIdParam(rawOperatorId: unknown): string {
  if (typeof rawOperatorId !== "string") {
    throw new AppError("Operator ID is required.", 400, "INVALID_OPERATOR_ID");
  }

  const trimmed = rawOperatorId.trim();
  if (!trimmed || !Types.ObjectId.isValid(trimmed)) {
    throw new AppError("Invalid operator ID format.", 400, "INVALID_OPERATOR_ID");
  }

  return trimmed;
}
