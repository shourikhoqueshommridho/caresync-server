import { Types } from "mongoose";
import {
  DOCTOR_SORT_VALUES,
  type DoctorListQuery,
  type DoctorSortValue,
  type FeaturedDoctorsQuery,
} from "../types/doctor";
import { AppError } from "./appError";
import { parsePositiveInteger, readSingleQueryString } from "./commonValidator";

const MAX_SEARCH_LENGTH = 100;
const MAX_FILTER_LENGTH = 150;
export const DEFAULT_FEATURED_DOCTORS_LIMIT = 4;
export const MAX_FEATURED_DOCTORS_LIMIT = 12;

function parseFeeQuery(rawValue: string | undefined, fieldName: string): number | undefined {
  if (rawValue === undefined || rawValue.length === 0) {
    return undefined;
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(rawValue)) {
    throw new AppError(
      `Query parameter "${fieldName}" must be a non-negative number with at most 2 decimal places.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  const minorUnits = Math.round(Number.parseFloat(rawValue) * 100);
  if (!Number.isSafeInteger(minorUnits)) {
    throw new AppError(`Query parameter "${fieldName}" is too large.`, 400, "VALIDATION_ERROR");
  }
  return minorUnits;
}

function isDoctorSortValue(value: string): value is DoctorSortValue {
  return (DOCTOR_SORT_VALUES as readonly string[]).includes(value);
}

export function validateFeaturedDoctorsQuery(query: unknown): FeaturedDoctorsQuery {
  const record =
    typeof query === "object" && query !== null ? (query as Record<string, unknown>) : {};

  const limit = parsePositiveInteger(
    readSingleQueryString(record["limit"], "limit"),
    "limit",
    DEFAULT_FEATURED_DOCTORS_LIMIT,
    MAX_FEATURED_DOCTORS_LIMIT,
  );

  return { limit };
}

export function validateDoctorListQuery(query: unknown): DoctorListQuery {
  const record =
    typeof query === "object" && query !== null ? (query as Record<string, unknown>) : {};

  const page = parsePositiveInteger(readSingleQueryString(record["page"], "page"), "page", 1);
  const limit = parsePositiveInteger(
    readSingleQueryString(record["limit"], "limit"),
    "limit",
    10,
    100,
  );

  const result: DoctorListQuery = { page, limit, sort: "name" };

  const search = readSingleQueryString(record["search"], "search");
  if (search !== undefined && search.length > 0) {
    if (search.length > MAX_SEARCH_LENGTH) {
      throw new AppError(
        `Query parameter "search" cannot exceed ${MAX_SEARCH_LENGTH} characters.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    result.search = search;
  }

  const department = readSingleQueryString(record["department"], "department");
  if (department !== undefined && department.length > 0) {
    if (department.length > MAX_FILTER_LENGTH) {
      throw new AppError("Invalid department filter.", 400, "VALIDATION_ERROR");
    }
    result.department = department;
  }

  const location = readSingleQueryString(record["location"], "location");
  if (location !== undefined && location.length > 0) {
    if (location.length > MAX_FILTER_LENGTH) {
      throw new AppError("Invalid location filter.", 400, "VALIDATION_ERROR");
    }
    result.location = location;
  }

  const condition = readSingleQueryString(record["condition"], "condition");
  if (condition !== undefined && condition.length > 0) {
    if (condition.length > MAX_FILTER_LENGTH) {
      throw new AppError("Invalid condition filter.", 400, "VALIDATION_ERROR");
    }
    result.condition = condition;
  }

  const minFee = parseFeeQuery(readSingleQueryString(record["minFee"], "minFee"), "minFee");
  if (minFee !== undefined) {
    result.minFeeMinorUnits = minFee;
  }
  const maxFee = parseFeeQuery(readSingleQueryString(record["maxFee"], "maxFee"), "maxFee");
  if (maxFee !== undefined) {
    result.maxFeeMinorUnits = maxFee;
  }
  if (minFee !== undefined && maxFee !== undefined && maxFee < minFee) {
    throw new AppError("maxFee cannot be less than minFee.", 400, "VALIDATION_ERROR");
  }

  const sort = readSingleQueryString(record["sort"], "sort");
  if (sort !== undefined && sort.length > 0) {
    if (!isDoctorSortValue(sort)) {
      throw new AppError(
        `Query parameter "sort" must be one of: ${DOCTOR_SORT_VALUES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    result.sort = sort;
  }

  return result;
}

export function validateDoctorIdParam(rawId: unknown): string {
  if (typeof rawId !== "string" || !Types.ObjectId.isValid(rawId.trim())) {
    throw new AppError("Invalid doctor ID.", 400, "INVALID_DOCTOR_ID");
  }
  return rawId.trim();
}
