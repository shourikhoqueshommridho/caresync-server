import { Router } from "express";
import {
  getMyPaymentsController,
  getMyPaymentStatusByTranIdController,
  initiateSslcommerzPaymentController,
  sslcommerzCancelCallbackController,
  sslcommerzFailCallbackController,
  sslcommerzIpnController,
  sslcommerzSuccessCallbackController,
} from "../controllers/paymentController";
import { authenticate, requirePatient } from "../middlewares/authMiddleware";

const paymentRoutes = Router();

// Authenticated patient endpoints
paymentRoutes.post(
  "/sslcommerz/initiate",
  authenticate,
  requirePatient,
  initiateSslcommerzPaymentController,
);
paymentRoutes.get("/my", authenticate, requirePatient, getMyPaymentsController);
paymentRoutes.get(
  "/status/:tranId",
  authenticate,
  requirePatient,
  getMyPaymentStatusByTranIdController,
);

// Public gateway callback & server-to-server IPN endpoints.
// Never mark a transaction PAID from callback params alone — the service
// validates every success/IPN notification with SSLCommerz's Validation API.
paymentRoutes.post("/sslcommerz/success", sslcommerzSuccessCallbackController);
paymentRoutes.get("/sslcommerz/success", sslcommerzSuccessCallbackController);
paymentRoutes.post("/sslcommerz/fail", sslcommerzFailCallbackController);
paymentRoutes.get("/sslcommerz/fail", sslcommerzFailCallbackController);
paymentRoutes.post("/sslcommerz/cancel", sslcommerzCancelCallbackController);
paymentRoutes.get("/sslcommerz/cancel", sslcommerzCancelCallbackController);
paymentRoutes.post("/sslcommerz/ipn", sslcommerzIpnController);

export default paymentRoutes;
