import { Types } from "mongoose";
import { Department } from "../models/Department";
import { User, normalizeUserRole, type UserDocument } from "../models/User";
import type { AuthenticatedUser } from "../types/auth";
import type { DoctorDepartmentRef } from "../types/doctor";
import type { SelfProfile, UpdateProfileInput } from "../types/profile";
import { AppError } from "../utils/appError";

async function toSelfProfile(user: UserDocument): Promise<SelfProfile> {
  const role = normalizeUserRole(user.role);
  const result: SelfProfile = {
    id: (user._id as Types.ObjectId).toString(),
    name: user.name,
    email: user.email,
    role,
    isActive: user.isActive,
    specialties: user.specialties ? [...user.specialties] : [],
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };

  if (user.profileImage !== undefined && user.profileImage.length > 0) {
    result.profileImage = user.profileImage;
  }
  if (user.phone !== undefined && user.phone.length > 0) {
    result.phone = user.phone;
  }
  if (user.bio !== undefined && user.bio.length > 0) {
    result.bio = user.bio;
  }
  if (user.location !== undefined && user.location.length > 0) {
    result.location = user.location;
  }
  if (user.consultationFeeMinorUnits !== undefined) {
    result.consultationFeeMinorUnits = user.consultationFeeMinorUnits;
  }
  if (user.consultationCurrency !== undefined) {
    result.consultationCurrency = user.consultationCurrency;
  }
  if (role === "OPERATOR") {
    result.operatorApprovalStatus = user.operatorApprovalStatus ?? "PENDING";
  }
  if (user.departmentId !== undefined) {
    const department = await Department.findById(user.departmentId).select("name slug");
    if (department) {
      const ref: DoctorDepartmentRef = {
        id: (department._id as Types.ObjectId).toString(),
        name: department.name,
        slug: department.slug,
      };
      result.department = ref;
    }
  }

  return result;
}

export async function getSelfProfile(userId: string): Promise<SelfProfile> {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError("User account not found.", 404, "USER_NOT_FOUND");
  }
  return toSelfProfile(user);
}

export async function updateSelfProfile(
  requester: AuthenticatedUser,
  input: UpdateProfileInput,
): Promise<SelfProfile> {
  if (Object.keys(input).length === 0) {
    throw new AppError("No updatable fields were provided.", 400, "VALIDATION_ERROR");
  }

  if (input.departmentId !== undefined) {
    const department = await Department.findOne({
      _id: new Types.ObjectId(input.departmentId),
      isActive: true,
    }).select("_id");
    if (!department) {
      throw new AppError("Department not found or inactive.", 404, "DEPARTMENT_NOT_FOUND");
    }
  }

  // Only these fields are ever written. Role, isActive, operatorApprovalStatus,
  // password, email and verification fields are unreachable from this route.
  const set: Record<string, unknown> = {};
  const unset: Record<string, 1> = {};
  if (input.name !== undefined) set["name"] = input.name;
  if (input.phone !== undefined) {
    if (input.phone.length === 0) unset["phone"] = 1;
    else set["phone"] = input.phone;
  }
  if (input.bio !== undefined) {
    if (input.bio.length === 0) unset["bio"] = 1;
    else set["bio"] = input.bio;
  }
  if (input.location !== undefined) {
    if (input.location.length === 0) unset["location"] = 1;
    else set["location"] = input.location;
  }
  if (input.avatarUrl !== undefined) {
    if (input.avatarUrl.length === 0) unset["profileImage"] = 1;
    else set["profileImage"] = input.avatarUrl;
  }
  if (input.departmentId !== undefined) set["departmentId"] = new Types.ObjectId(input.departmentId);
  if (input.specialties !== undefined) set["specialties"] = input.specialties;
  if (input.consultationFeeMinorUnits !== undefined) {
    set["consultationFeeMinorUnits"] = input.consultationFeeMinorUnits;
  }
  if (input.consultationCurrency !== undefined) {
    set["consultationCurrency"] = input.consultationCurrency;
  }

  const update: Record<string, unknown> = {};
  if (Object.keys(set).length > 0) update["$set"] = set;
  if (Object.keys(unset).length > 0) update["$unset"] = unset;

  const user = await User.findByIdAndUpdate(requester.id, update, {
    new: true,
    runValidators: true,
  });
  if (!user) {
    throw new AppError("User account not found.", 404, "USER_NOT_FOUND");
  }
  return toSelfProfile(user);
}
