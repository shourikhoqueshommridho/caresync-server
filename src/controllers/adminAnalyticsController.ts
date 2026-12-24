import type { RequestHandler } from "express";
import {
  getAdminGlobalAnalytics,
  parseAnalyticsDateRange,
} from "../services/adminAnalyticsService";
import { exportAdminPayments } from "../services/adminPaymentService";
import type { ApiSuccessResponse } from "../types/api";
import { validateAdminPaymentListQuery } from "../utils/adminPaymentValidator";

export const adminGlobalAnalyticsController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    const range = parseAnalyticsDateRange(req.query);
    const data = await getAdminGlobalAnalytics(range);
    const payload: ApiSuccessResponse<typeof data> = {
      success: true,
      message: "Global analytics retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminExportPaymentsController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    const query = validateAdminPaymentListQuery(req.query);
    const data = await exportAdminPayments({
      ...(query.search ? { search: query.search } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.currency ? { currency: query.currency } : {}),
    });
    const payload: ApiSuccessResponse<typeof data> = {
      success: true,
      message: "Transaction export data retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
