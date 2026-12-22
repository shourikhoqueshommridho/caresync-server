import type { RequestHandler } from "express";
import {
  approveOperator,
  listOperators,
  rejectOperator,
} from "../services/adminService";
import type {
  OperatorListResponseData,
  OperatorStatusUpdateResponseData,
} from "../types/admin";
import type { ApiSuccessResponse } from "../types/api";
import {
  validateOperatorIdParam,
  validateOperatorListQuery,
} from "../utils/adminValidator";

export const getOperators: RequestHandler = async (req, res, next) => {
  try {
    const query = validateOperatorListQuery(req.query);
    const data = await listOperators(query);

    const payload: ApiSuccessResponse<OperatorListResponseData> = {
      success: true,
      message: "Operators retrieved successfully.",
      data,
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const approveOperatorController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    const operatorId = validateOperatorIdParam(req.params["operatorId"]);
    const data = await approveOperator(operatorId, req.user?.id);

    const payload: ApiSuccessResponse<OperatorStatusUpdateResponseData> = {
      success: true,
      message: "Operator approved successfully.",
      data,
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const rejectOperatorController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    const operatorId = validateOperatorIdParam(req.params["operatorId"]);
    const data = await rejectOperator(operatorId);

    const payload: ApiSuccessResponse<OperatorStatusUpdateResponseData> = {
      success: true,
      message: "Operator rejected successfully.",
      data,
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
