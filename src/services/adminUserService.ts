import { Types } from "mongoose";
import { Department } from "../models/Department";
import { recordAdminAction } from "../models/AdminAuditLog";
import { User, normalizeUserRole, toSafeUser, type UserDocument } from "../models/User";
import type { UserRole } from "../types/auth";
import type {
  AdminOperatorDetail,
  AdminUserListQuery,
  AdminUserListResponseData,
  AdminUserMutationResponseData,
} from "../types/adminUsers";
import { evaluateAdminLockout } from "../utils/adminSafety";
import { escapeRegex } from "../utils/adminValidator";
import { AppError } from "../utils/appError";
import { buildPagination } from "../utils/pagination";

async function activeAdminCount(): Promise<number> {
  return User.countDocuments({ role: "ADMIN", isActive: true });
}

async function assertNotRemovingLastAdmin(
  target: UserDocument,
  actorId: string,
  targetId: string,
  nextRole?: UserRole,
  nextActive?: boolean,
): Promise<void> {
  const decision = evaluateAdminLockout({
    targetRole: normalizeUserRole(target.role),
    targetId,
    actorId,
    activeAdminCount: await activeAdminCount(),
    ...(nextRole !== undefined ? { nextRole } : {}),
    ...(nextActive !== undefined ? { nextActive } : {}),
  });

  if (!decision.allowed) {
    throw new AppError(decision.message, decision.statusCode, decision.code);
  }
}

export async function listAdminUsers(
  query: AdminUserListQuery,
): Promise<AdminUserListResponseData> {
  const filter: Record<string, unknown> = {};
  if (query.role !== undefined) {
    filter["role"] = query.role;
  }
  if (query.isActive !== undefined) {
    filter["isActive"] = query.isActive;
  }
  if (query.search !== undefined) {
    filter["$or"] = [
      { name: new RegExp(escapeRegex(query.search), "i") },
      { email: new RegExp(escapeRegex(query.search), "i") },
    ];
  }

  const skip = (query.page - 1) * query.limit;
  // Password is select:false at the schema level; toSafeUser is the only output path.
  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(query.limit),
    User.countDocuments(filter),
  ]);

  return {
    users: users.map(toSafeUser),
    pagination: buildPagination(query.page, query.limit, total),
  };
}

export async function setUserActiveStatus(
  actorId: string,
  targetId: string,
  isActive: boolean,
): Promise<AdminUserMutationResponseData> {
  const target = await User.findById(targetId);
  if (!target) {
    throw new AppError("User not found.", 404, "USER_NOT_FOUND");
  }
  if (targetId === actorId && !isActive) {
    throw new AppError("You cannot deactivate your own account.", 403, "SELF_DEACTIVATION");
  }
  await assertNotRemovingLastAdmin(target, actorId, targetId, undefined, isActive);

  const updated = await User.findByIdAndUpdate(
    targetId,
    { $set: { isActive } },
    { new: true, runValidators: true },
  );
  if (!updated) {
    throw new AppError("User not found.", 404, "USER_NOT_FOUND");
  }
  await recordAdminAction(
    new Types.ObjectId(actorId),
    isActive ? "USER_ACTIVATED" : "USER_DEACTIVATED",
    "User",
    targetId,
    { previousIsActive: target.isActive },
  );
  return { user: toSafeUser(updated) };
}

export async function setUserRole(
  actorId: string,
  targetId: string,
  role: UserRole,
): Promise<AdminUserMutationResponseData> {
  if (targetId === actorId) {
    throw new AppError("You cannot change your own role.", 403, "SELF_ROLE_CHANGE");
  }
  const target = await User.findById(targetId);
  if (!target) {
    throw new AppError("User not found.", 404, "USER_NOT_FOUND");
  }
  await assertNotRemovingLastAdmin(target, actorId, targetId, role, undefined);

  const set: Record<string, unknown> = { role };
  if (role === "OPERATOR" && target.operatorApprovalStatus === undefined) {
    set["operatorApprovalStatus"] = "PENDING";
  }
  const updated = await User.findByIdAndUpdate(targetId, { $set: set }, { new: true, runValidators: true });
  if (!updated) {
    throw new AppError("User not found.", 404, "USER_NOT_FOUND");
  }
  await recordAdminAction(new Types.ObjectId(actorId), "USER_ROLE_CHANGED", "User", targetId, {
    previousRole: target.role,
    nextRole: role,
  });
  return { user: toSafeUser(updated) };
}

export async function getAdminOperatorDetail(id: string): Promise<AdminOperatorDetail> {
  const operator = await User.findOne({ _id: new Types.ObjectId(id), role: "OPERATOR" });
  if (!operator) {
    throw new AppError("Operator not found.", 404, "OPERATOR_NOT_FOUND");
  }

  const result: AdminOperatorDetail = {
    user: toSafeUser(operator),
    specialties: operator.specialties ? [...operator.specialties] : [],
  };
  if (operator.bio !== undefined && operator.bio.length > 0) result.bio = operator.bio;
  if (operator.location !== undefined && operator.location.length > 0) result.location = operator.location;
  if (operator.consultationFeeMinorUnits !== undefined) {
    result.consultationFeeMinorUnits = operator.consultationFeeMinorUnits;
  }
  if (operator.consultationCurrency !== undefined) {
    result.consultationCurrency = operator.consultationCurrency;
  }
  if (operator.departmentId !== undefined) {
    const department = await Department.findById(operator.departmentId).select("name slug");
    if (department) {
      result.department = {
        id: (department._id as Types.ObjectId).toString(),
        name: department.name,
        slug: department.slug,
      };
    }
  }
  return result;
}
