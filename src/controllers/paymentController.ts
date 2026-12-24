import type { RequestHandler } from "express";
import { Types } from "mongoose";
import {
  getPatientPaymentByTranId,
  getPatientPaymentReceipt,
  initiateSslcommerzCheckout,
  listPatientPayments,
  processSslcommerzCancelCallback,
  processSslcommerzFailureCallback,
  processSslcommerzVerifiedCallback,
  type SslcommerzCallbackPayload,
} from "../services/paymentService";
import type { ApiSuccessResponse } from "../types/api";
import { AppError } from "../utils/appError";
import { buildFrontendPaymentReturnUrl } from "../utils/sslcommerz";

function getAuthenticatedUserId(req: Parameters<RequestHandler>[0]): string {
  if (!req.user?.id) {
    throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
  }
  return req.user.id;
}

function readCallbackPayload(req: Parameters<RequestHandler>[0]): SslcommerzCallbackPayload {
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<
    string,
    unknown
  >;
  const query = (req.query && typeof req.query === "object" ? req.query : {}) as Record<
    string,
    unknown
  >;

  return {
    tran_id: body["tran_id"] ?? query["tran_id"],
    val_id: body["val_id"] ?? query["val_id"],
    status: body["status"] ?? query["status"],
    error: body["error"] ?? query["error"],
  };
}

export const initiateSslcommerzPaymentController: RequestHandler = async (req, res) => {
  const patientId = getAuthenticatedUserId(req);
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<
    string,
    unknown
  >;

  const appointmentId =
    typeof body["appointmentId"] === "string" ? body["appointmentId"].trim() : "";
  const idempotencyKey =
    typeof body["idempotencyKey"] === "string" ? body["idempotencyKey"].trim() : undefined;

  if (!Types.ObjectId.isValid(appointmentId)) {
    throw new AppError("A valid appointmentId is required.", 400, "INVALID_APPOINTMENT_ID");
  }

  const result = await initiateSslcommerzCheckout(patientId, appointmentId, idempotencyKey);

  console.info("[CareSync][SSLCommerz] Checkout session ready", {
    appointmentId,
    tranId: result.tranId,
    amountMinorUnits: result.payment.amountMinorUnits,
    currency: result.payment.currency,
  });

  const response: ApiSuccessResponse<typeof result> = {
    success: true,
    message: "SSLCommerz checkout session created.",
    data: result,
  };
  res.status(200).json(response);
};

export const sslcommerzSuccessCallbackController: RequestHandler = async (req, res) => {
  const payload = readCallbackPayload(req);
  const rawTranId = typeof payload.tran_id === "string" ? payload.tran_id.trim() : "";

  try {
    const result = await processSslcommerzVerifiedCallback(payload);
    res.redirect(
      303,
      buildFrontendPaymentReturnUrl({
        status: "success",
        tranId: result.tranId,
      }),
    );
  } catch (error) {
    console.warn(
      `[CareSync][SSLCommerz] Success callback verification failed: ${
        error instanceof Error ? error.message : "unknown"
      }`,
    );
    res.redirect(
      303,
      buildFrontendPaymentReturnUrl({
        status: "failed",
        ...(rawTranId ? { tranId: rawTranId } : {}),
      }),
    );
  }
};

export const sslcommerzFailCallbackController: RequestHandler = async (req, res) => {
  const payload = readCallbackPayload(req);
  let tranId = typeof payload.tran_id === "string" ? payload.tran_id.trim() : "";

  try {
    const result = await processSslcommerzFailureCallback(payload);
    tranId = result.tranId || tranId;
  } catch (error) {
    console.warn(
      `[CareSync][SSLCommerz] Fail callback processing warning: ${
        error instanceof Error ? error.message : "unknown"
      }`,
    );
  }

  res.redirect(
    303,
    buildFrontendPaymentReturnUrl({
      status: "failed",
      ...(tranId ? { tranId } : {}),
    }),
  );
};

export const sslcommerzCancelCallbackController: RequestHandler = async (req, res) => {
  const payload = readCallbackPayload(req);
  let tranId = typeof payload.tran_id === "string" ? payload.tran_id.trim() : "";

  try {
    const result = await processSslcommerzCancelCallback(payload);
    tranId = result.tranId || tranId;
  } catch (error) {
    console.warn(
      `[CareSync][SSLCommerz] Cancel callback processing warning: ${
        error instanceof Error ? error.message : "unknown"
      }`,
    );
  }

  res.redirect(
    303,
    buildFrontendPaymentReturnUrl({
      status: "cancelled",
      ...(tranId ? { tranId } : {}),
    }),
  );
};

export const sslcommerzIpnController: RequestHandler = async (req, res) => {
  const payload = readCallbackPayload(req);
  const status = typeof payload.status === "string" ? payload.status.trim().toUpperCase() : "";

  if (status === "FAILED") {
    const result = await processSslcommerzFailureCallback(payload);
    res.status(200).json({
      success: true,
      message: "IPN failure recorded.",
      data: { tranId: result.tranId },
    });
    return;
  }

  if (status === "CANCELLED") {
    const result = await processSslcommerzCancelCallback(payload);
    res.status(200).json({
      success: true,
      message: "IPN cancellation recorded.",
      data: { tranId: result.tranId },
    });
    return;
  }

  const result = await processSslcommerzVerifiedCallback(payload);
  res.status(200).json({
    success: true,
    message: "IPN verified and processed.",
    data: {
      tranId: result.tranId,
      paymentStatus: result.payment.status,
    },
  });
};

export const getMyPaymentsController: RequestHandler = async (req, res) => {
  const patientId = getAuthenticatedUserId(req);
  const rawPage = typeof req.query["page"] === "string" ? Number.parseInt(req.query["page"], 10) : 1;
  const rawLimit =
    typeof req.query["limit"] === "string" ? Number.parseInt(req.query["limit"], 10) : 20;

  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 20;

  const data = await listPatientPayments(patientId, page, limit);
  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: "Payment history retrieved.",
    data,
  };
  res.status(200).json(response);
};

export const getMyPaymentStatusByTranIdController: RequestHandler = async (req, res) => {
  const patientId = getAuthenticatedUserId(req);
  const tranId = typeof req.params["tranId"] === "string" ? req.params["tranId"] : "";
  const data = await getPatientPaymentByTranId(patientId, tranId);

  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: "Payment status retrieved.",
    data,
  };
  res.status(200).json(response);
};

export const getMyPaymentReceiptController: RequestHandler = async (req, res) => {
  const patientId = getAuthenticatedUserId(req);
  const paymentId = typeof req.params["paymentId"] === "string" ? req.params["paymentId"] : "";
  const data = await getPatientPaymentReceipt(patientId, paymentId);

  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: "Payment receipt retrieved.",
    data,
  };
  res.status(200).json(response);
};
