import type { RequestHandler } from "express";
import {
  getAdminOperatorDetail,
  listAdminUsers,
  setUserActiveStatus,
  setUserRole,
} from "../services/adminUserService";
import type { ApiSuccessResponse } from "../types/api";
import type {
  AdminOperatorDetail,
  AdminUserListResponseData,
  AdminUserMutationResponseData,
} from "../types/adminUsers";
import { AppError } from "../utils/appError";
import { validateObjectIdString } from "../utils/commonValidator";
import {
  validateAdminUserListQuery,
  validateRoleUpdate,
  validateStatusUpdate,
} from "../utils/adminUserValidator";

function actorId(req: { user?: { id?: string } }): string {
  if (!req.user?.id) {
    throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
  }
  return req.user.id;
}

export const adminListUsersController: RequestHandler = async (req, res, next) => {
  try {
    const query = validateAdminUserListQuery(req.query);
    const data = await listAdminUsers(query);
    const payload: ApiSuccessResponse<AdminUserListResponseData> = {
      success: true,
      message: "Users retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminUpdateUserStatusController: RequestHandler = async (req, res, next) => {
  try {
    const id = validateObjectIdString(req.params["id"], "User ID", "INVALID_USER_ID");
    const isActive = validateStatusUpdate(req.body);
    const data = await setUserActiveStatus(actorId(req), id, isActive);
    const payload: ApiSuccessResponse<AdminUserMutationResponseData> = {
      success: true,
      message: "User status updated successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminUpdateUserRoleController: RequestHandler = async (req, res, next) => {
  try {
    const id = validateObjectIdString(req.params["id"], "User ID", "INVALID_USER_ID");
    const role = validateRoleUpdate(req.body);
    const data = await setUserRole(actorId(req), id, role);
    const payload: ApiSuccessResponse<AdminUserMutationResponseData> = {
      success: true,
      message: "User role updated successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminGetOperatorController: RequestHandler = async (req, res, next) => {
  try {
    const id = validateObjectIdString(req.params["id"], "Operator ID", "INVALID_OPERATOR_ID");
    const data = await getAdminOperatorDetail(id);
    const payload: ApiSuccessResponse<AdminOperatorDetail> = {
      success: true,
      message: "Operator retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
