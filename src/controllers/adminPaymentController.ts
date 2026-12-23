import type { RequestHandler } from "express";
import { listAdminPayments } from "../services/adminPaymentService";
import type { ApiSuccessResponse } from "../types/api";
import type { AdminPaymentListResponseData } from "../types/adminPayments";
import { validateAdminPaymentListQuery } from "../utils/adminPaymentValidator";

export const adminListPaymentsController: RequestHandler = async (req, res, next) => {
  try {
    const query = validateAdminPaymentListQuery(req.query);
    const data = await listAdminPayments(query);
    const payload: ApiSuccessResponse<AdminPaymentListResponseData> = {
      success: true,
      message: "Transactions retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
