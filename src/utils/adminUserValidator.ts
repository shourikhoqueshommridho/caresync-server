import { USER_ROLES, type UserRole } from "../types/auth";
import type { AdminUserListQuery } from "../types/adminUsers";
import { AppError } from "./appError";
import { parsePositiveInteger, readSingleQueryString } from "./commonValidator";

export function validateAdminUserListQuery(query: unknown): AdminUserListQuery {
  const record =
    typeof query === "object" && query !== null ? (query as Record<string, unknown>) : {};
  const result: AdminUserListQuery = {
    page: parsePositiveInteger(readSingleQueryString(record["page"], "page"), "page", 1),
    limit: parsePositiveInteger(
      readSingleQueryString(record["limit"], "limit"),
      "limit",
      10,
      100,
    ),
  };

  const search = readSingleQueryString(record["search"], "search");
  if (search !== undefined && search.length > 0) {
    if (search.length > 100) {
      throw new AppError("search cannot exceed 100 characters.", 400, "VALIDATION_ERROR");
    }
    result.search = search;
  }

  const role = readSingleQueryString(record["role"], "role");
  if (role !== undefined && role.length > 0) {
    const normalized = role.toUpperCase();
    if (!(USER_ROLES as readonly string[]).includes(normalized)) {
      throw new AppError(
        `role must be one of: ${USER_ROLES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    result.role = normalized as UserRole;
  }

  const isActive = readSingleQueryString(record["isActive"], "isActive");
  if (isActive !== undefined && isActive.length > 0) {
    if (isActive !== "true" && isActive !== "false") {
      throw new AppError('isActive must be "true" or "false".', 400, "VALIDATION_ERROR");
    }
    result.isActive = isActive === "true";
  }

  return result;
}

export function validateStatusUpdate(body: unknown): boolean {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("Request body must be a JSON object.", 400, "VALIDATION_ERROR");
  }
  const value = (body as Record<string, unknown>)["isActive"];
  if (typeof value !== "boolean") {
    throw new AppError('Field "isActive" must be a boolean.', 400, "VALIDATION_ERROR");
  }
  return value;
}

export function validateRoleUpdate(body: unknown): UserRole {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("Request body must be a JSON object.", 400, "VALIDATION_ERROR");
  }
  const value = (body as Record<string, unknown>)["role"];
  if (typeof value !== "string" || !(USER_ROLES as readonly string[]).includes(value.toUpperCase())) {
    throw new AppError(`role must be one of: ${USER_ROLES.join(", ")}.`, 400, "VALIDATION_ERROR");
  }
  return value.toUpperCase() as UserRole;
}
