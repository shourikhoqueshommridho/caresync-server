import type { RequestHandler } from "express";
import { getOperatorAnalytics } from "../services/analyticsService";
import type { ApiSuccessResponse } from "../types/api";
import type { OperatorAnalyticsData } from "../types/analytics";
import { AppError } from "../utils/appError";
import { validateAnalyticsDateRange } from "../utils/analyticsValidator";

export const getOperatorAnalyticsController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user || req.user.role !== "OPERATOR") {
      throw new AppError("Operator access required.", 403, "FORBIDDEN");
    }
    // The operator id is always taken from the authenticated session/JWT.
    const range = validateAnalyticsDateRange(req.query);
    const data = await getOperatorAnalytics(req.user.id, range);
    const payload: ApiSuccessResponse<OperatorAnalyticsData> = {
      success: true,
      message: "Operator analytics retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
