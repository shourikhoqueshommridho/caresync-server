import { Types } from "mongoose";
import { recordAdminAction } from "../models/AdminAuditLog";
import { User, normalizeUserRole } from "../models/User";
import { attachDepartmentsToSafeUsers } from "./authService";
import type {
  OperatorListQuery,
  OperatorListResponseData,
  OperatorStatusUpdateResponseData,
} from "../types/admin";
import type { OperatorApprovalStatus } from "../types/auth";
import { escapeRegex } from "../utils/adminValidator";
import { AppError } from "../utils/appError";

type OperatorTargetStatus = Extract<OperatorApprovalStatus, "APPROVED" | "REJECTED">;

function buildOperatorListFilter(
  query: OperatorListQuery,
): Record<string, unknown> {
  const conditions: Record<string, unknown>[] = [{ role: "OPERATOR" }];

  if (query.status !== undefined) {
    if (query.status === "PENDING") {
      // Match both explicit PENDING records and legacy operator records missing the field.
      conditions.push({
        $or: [
          { operatorApprovalStatus: "PENDING" },
          { operatorApprovalStatus: { $exists: false } },
          { operatorApprovalStatus: null },
        ],
      });
    } else {
      conditions.push({ operatorApprovalStatus: query.status });
    }
  }

  if (query.search !== undefined) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    conditions.push({
      $or: [{ name: pattern }, { email: pattern }],
    });
  }

  if (conditions.length === 1 && conditions[0] !== undefined) {
    return conditions[0];
  }

  return { $and: conditions };
}

export async function listOperators(
  query: OperatorListQuery,
): Promise<OperatorListResponseData> {
  const filter = buildOperatorListFilter(query);
  const skip = (query.page - 1) * query.limit;

  const [operatorDocs, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit),
    User.countDocuments(filter),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    operators: await attachDepartmentsToSafeUsers(operatorDocs),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasNextPage: totalPages > 0 && query.page < totalPages,
      hasPrevPage: query.page > 1 && totalPages > 0,
    },
  };
}

async function transitionOperatorApprovalStatus(
  operatorId: string,
  targetStatus: OperatorTargetStatus,
  actorId?: string,
): Promise<OperatorStatusUpdateResponseData> {
  const existingBeforeUpdate = await User.findById(operatorId).select(
    "role operatorApprovalStatus",
  );
  if (!existingBeforeUpdate) {
    throw new AppError("Operator account not found.", 404, "OPERATOR_NOT_FOUND");
  }
  if (normalizeUserRole(existingBeforeUpdate.role) !== "OPERATOR") {
    throw new AppError(
      "The specified user is not an operator account.",
      400,
      "NOT_AN_OPERATOR",
    );
  }
  const previousStatus = existingBeforeUpdate.operatorApprovalStatus ?? "PENDING";

  const updatedOperator = await User.findOneAndUpdate(
    {
      _id: operatorId,
      role: "OPERATOR",
      operatorApprovalStatus: { $ne: targetStatus },
    },
    {
      $set: { operatorApprovalStatus: targetStatus },
    },
    {
      returnDocument: "after",
      runValidators: true,
    },
  );

  if (updatedOperator) {
    if (actorId !== undefined) {
      await recordAdminAction(
        new Types.ObjectId(actorId),
        targetStatus === "APPROVED" ? "OPERATOR_APPROVED" : "OPERATOR_REJECTED",
        "User",
        operatorId,
        { previousStatus, nextStatus: targetStatus },
      );
    }
    const [safeOperator] = await attachDepartmentsToSafeUsers([updatedOperator]);
    if (!safeOperator) {
      throw new AppError("Failed to serialize operator account.", 500, "INTERNAL_ERROR");
    }
    return { operator: safeOperator };
  }

  // Re-check why the atomic conditional update returned no document.
  const existingUser = await User.findById(operatorId).select(
    "role operatorApprovalStatus",
  );

  if (!existingUser) {
    throw new AppError("Operator account not found.", 404, "OPERATOR_NOT_FOUND");
  }

  if (normalizeUserRole(existingUser.role) !== "OPERATOR") {
    throw new AppError(
      "The specified user is not an operator account.",
      400,
      "NOT_AN_OPERATOR",
    );
  }

  const alreadyCode =
    targetStatus === "APPROVED"
      ? "OPERATOR_ALREADY_APPROVED"
      : "OPERATOR_ALREADY_REJECTED";
  const alreadyMessage =
    targetStatus === "APPROVED"
      ? "Operator account is already approved."
      : "Operator account is already rejected.";

  throw new AppError(alreadyMessage, 409, alreadyCode);
}

export async function approveOperator(
  operatorId: string,
  actorId?: string,
): Promise<OperatorStatusUpdateResponseData> {
  return transitionOperatorApprovalStatus(operatorId, "APPROVED", actorId);
}

export async function rejectOperator(
  operatorId: string,
  actorId?: string,
): Promise<OperatorStatusUpdateResponseData> {
  return transitionOperatorApprovalStatus(operatorId, "REJECTED", actorId);
}
