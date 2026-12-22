import type {
  CreateDepartmentInput,
  DepartmentListQuery,
  UpdateDepartmentInput,
} from "../types/department";
import { AppError } from "./appError";
import {
  asRecord,
  assertOptionalHttpUrl,
  isValidSlug,
  parsePositiveInteger,
  readOptionalString,
  readRequiredString,
  readSingleQueryString,
  slugify,
} from "./commonValidator";

const MAX_SEARCH_LENGTH = 100;

export function validateCreateDepartmentInput(body: unknown): CreateDepartmentInput {
  const record = asRecord(body);
  const name = readRequiredString(record, "name", 100);
  if (name.length < 2) {
    throw new AppError("Department name must be at least 2 characters.", 400, "VALIDATION_ERROR");
  }

  const rawSlug = readOptionalString(record, "slug", 120);
  const slug = rawSlug !== undefined && rawSlug.length > 0 ? slugify(rawSlug) : slugify(name);
  if (!isValidSlug(slug)) {
    throw new AppError(
      "Slug must contain lowercase letters, numbers and single hyphens.",
      400,
      "INVALID_SLUG",
    );
  }

  const description = readRequiredString(record, "description", 1000);
  if (description.length < 10) {
    throw new AppError("Description must be at least 10 characters.", 400, "VALIDATION_ERROR");
  }

  const iconUrl = readOptionalString(record, "iconUrl", 500);
  assertOptionalHttpUrl(iconUrl, "iconUrl");

  const input: CreateDepartmentInput = { name, slug, description };
  if (iconUrl !== undefined && iconUrl.length > 0) {
    input.iconUrl = iconUrl;
  }
  return input;
}

export function validateUpdateDepartmentInput(body: unknown): UpdateDepartmentInput {
  const record = asRecord(body);
  const allowed = new Set(["name", "slug", "description", "iconUrl", "isActive"]);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new AppError(`Field "${key}" is not updatable.`, 400, "INVALID_UPDATE_FIELD");
    }
  }

  const result: UpdateDepartmentInput = {};

  if (record["name"] !== undefined) {
    const name = readRequiredString(record, "name", 100);
    if (name.length < 2) {
      throw new AppError("Department name must be at least 2 characters.", 400, "VALIDATION_ERROR");
    }
    result.name = name;
  }

  if (record["slug"] !== undefined) {
    const slug = slugify(readRequiredString(record, "slug", 120));
    if (!isValidSlug(slug)) {
      throw new AppError("Invalid slug format.", 400, "INVALID_SLUG");
    }
    result.slug = slug;
  }

  if (record["description"] !== undefined) {
    const description = readRequiredString(record, "description", 1000);
    if (description.length < 10) {
      throw new AppError("Description must be at least 10 characters.", 400, "VALIDATION_ERROR");
    }
    result.description = description;
  }

  if (record["iconUrl"] !== undefined) {
    const iconUrl = readOptionalString(record, "iconUrl", 500);
    assertOptionalHttpUrl(iconUrl, "iconUrl");
    if (iconUrl !== undefined) {
      // Empty string clears the optional icon.
      result.iconUrl = iconUrl;
    }
  }

  if (record["isActive"] !== undefined) {
    if (typeof record["isActive"] !== "boolean") {
      throw new AppError("Field \"isActive\" must be a boolean.", 400, "VALIDATION_ERROR");
    }
    result.isActive = record["isActive"];
  }

  return result;
}

export function validateDepartmentListQuery(query: unknown): DepartmentListQuery {
  const record =
    typeof query === "object" && query !== null ? (query as Record<string, unknown>) : {};
  const page = parsePositiveInteger(readSingleQueryString(record["page"], "page"), "page", 1);
  const limit = parsePositiveInteger(
    readSingleQueryString(record["limit"], "limit"),
    "limit",
    10,
    100,
  );

  const result: DepartmentListQuery = { page, limit };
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

  const includeInactive = readSingleQueryString(record["includeInactive"], "includeInactive");
  if (includeInactive !== undefined && includeInactive.length > 0) {
    if (includeInactive !== "true" && includeInactive !== "false") {
      throw new AppError(
        'Query parameter "includeInactive" must be "true" or "false".',
        400,
        "VALIDATION_ERROR",
      );
    }
    result.includeInactive = includeInactive === "true";
  }

  return result;
}

export function validateDepartmentSlugParam(rawSlug: unknown): string {
  if (typeof rawSlug !== "string" || !isValidSlug(rawSlug.trim())) {
    throw new AppError("Invalid department slug.", 400, "INVALID_SLUG");
  }
  return rawSlug.trim();
}
