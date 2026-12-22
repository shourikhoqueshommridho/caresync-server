import { Types } from "mongoose";
import { Department, toSafeDepartment, type DepartmentDocument } from "../models/Department";
import type {
  CreateDepartmentInput,
  DepartmentListQuery,
  DepartmentListResponseData,
  DepartmentResponseData,
  UpdateDepartmentInput,
} from "../types/department";
import { AppError } from "../utils/appError";
import { escapeRegex } from "../utils/adminValidator";
import { buildPagination } from "../utils/pagination";

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

async function assertNoDuplicate(
  input: { name?: string; slug?: string },
  excludeId?: string,
): Promise<void> {
  const conditions: Record<string, unknown>[] = [];
  if (input.name !== undefined) {
    conditions.push({ normalizedName: input.name.trim().toLowerCase() });
  }
  if (input.slug !== undefined) {
    conditions.push({ slug: input.slug });
  }
  if (conditions.length === 0) {
    return;
  }

  const existing = await Department.findOne({
    $or: conditions,
    ...(excludeId !== undefined ? { _id: { $ne: new Types.ObjectId(excludeId) } } : {}),
  }).select("name slug");

  if (existing) {
    throw new AppError(
      existing.slug === input.slug
        ? `A department with slug "${input.slug}" already exists.`
        : `A department with name "${existing.name}" already exists.`,
      409,
      "DEPARTMENT_ALREADY_EXISTS",
    );
  }
}

export async function createDepartment(input: CreateDepartmentInput): Promise<DepartmentResponseData> {
  await assertNoDuplicate(input);

  const data = {
    name: input.name,
    normalizedName: input.name.trim().toLowerCase(),
    slug: input.slug,
    description: input.description,
    isActive: true,
    ...(input.iconUrl !== undefined ? { iconUrl: input.iconUrl } : {}),
  };

  try {
    const department = await Department.create(data);
    return { department: toSafeDepartment(department) };
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError("Department name or slug already exists.", 409, "DEPARTMENT_ALREADY_EXISTS");
    }
    throw error;
  }
}

export async function listDepartments(
  query: DepartmentListQuery,
  allowInactive: boolean,
): Promise<DepartmentListResponseData> {
  const filter: Record<string, unknown> = {};
  if (!(allowInactive && query.includeInactive === true)) {
    filter["isActive"] = true;
  }
  if (query.search !== undefined) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    filter["$or"] = [{ name: pattern }, { description: pattern }];
  }

  const skip = (query.page - 1) * query.limit;
  const [departments, total] = await Promise.all([
    Department.find(filter).sort({ name: 1, _id: 1 }).skip(skip).limit(query.limit),
    Department.countDocuments(filter),
  ]);

  return {
    departments: departments.map(toSafeDepartment),
    pagination: buildPagination(query.page, query.limit, total),
  };
}

export async function getDepartmentBySlug(
  slug: string,
  allowInactive = false,
): Promise<DepartmentResponseData> {
  const department = await Department.findOne(
    allowInactive ? { slug } : { slug, isActive: true },
  );
  if (!department) {
    throw new AppError("Department not found.", 404, "DEPARTMENT_NOT_FOUND");
  }
  return { department: toSafeDepartment(department) };
}

export async function getDepartmentById(id: string): Promise<DepartmentResponseData> {
  const department = await Department.findById(id);
  if (!department) {
    throw new AppError("Department not found.", 404, "DEPARTMENT_NOT_FOUND");
  }
  return { department: toSafeDepartment(department) };
}

export async function updateDepartment(
  id: string,
  input: UpdateDepartmentInput,
): Promise<DepartmentResponseData> {
  if (Object.keys(input).length === 0) {
    throw new AppError("No updatable fields were provided.", 400, "VALIDATION_ERROR");
  }
  await assertNoDuplicate(
    {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
    },
    id,
  );

  const set: Record<string, unknown> = {};
  if (input.name !== undefined) {
    set["name"] = input.name;
    set["normalizedName"] = input.name.trim().toLowerCase();
  }
  if (input.slug !== undefined) {
    set["slug"] = input.slug;
  }
  if (input.description !== undefined) {
    set["description"] = input.description;
  }
  if (input.iconUrl !== undefined) {
    if (input.iconUrl.length === 0) {
      set["$unset"] = { iconUrl: 1 };
    } else {
      set["iconUrl"] = input.iconUrl;
    }
  }
  if (input.isActive !== undefined) {
    set["isActive"] = input.isActive;
  }

  const update: Record<string, unknown> = { $set: set };
  if ("$unset" in set) {
    const unset = set["$unset"];
    delete set["$unset"];
    update["$unset"] = unset;
  }

  let department: DepartmentDocument | null;
  try {
    department = await Department.findByIdAndUpdate(id, update, {
      new: true,
      runValidators: true,
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError("Department name or slug already exists.", 409, "DEPARTMENT_ALREADY_EXISTS");
    }
    throw error;
  }

  if (!department) {
    throw new AppError("Department not found.", 404, "DEPARTMENT_NOT_FOUND");
  }
  return { department: toSafeDepartment(department) };
}

/**
 * Safe alternative to hard deletion: deactivate only. Referenced departments
 * remain in the database so existing operator profiles keep a valid reference.
 */
export async function deactivateDepartment(id: string): Promise<DepartmentResponseData> {
  return updateDepartment(id, { isActive: false });
}
