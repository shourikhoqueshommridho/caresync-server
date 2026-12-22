import { AppError } from "./appError";
import { env } from "../config/env";
import { parseAllowedOrigins } from "../middlewares/cors";
import type { SupportedCurrency } from "../types/booking";
import crypto from "node:crypto";

const SANDBOX_HOST = "sandbox.sslcommerz.com";
const LIVE_HOST = "securepay.sslcommerz.com";
const SANDBOX_BASE_URL = `https://${SANDBOX_HOST}`;
const LIVE_BASE_URL = `https://${LIVE_HOST}`;
const GATEWAY_TIMEOUT_MS = 15_000;

export const ALLOWED_SSLCOMMERZ_REDIRECT_HOSTS: ReadonlySet<string> = new Set([
  SANDBOX_HOST,
  LIVE_HOST,
]);

export interface SslcommerzConfig {
  storeId: string;
  storePassword: string;
  isLive: boolean;
  backendUrl: string;
  frontendUrl: string;
}

export interface SslcommerzInitRequest {
  tranId: string;
  amountMinorUnits: number;
  currency: SupportedCurrency;
  productName: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  config: SslcommerzConfig;
}

export interface SslcommerzInitResult {
  gatewayUrl: string;
  sessionKey?: string;
}

export interface SslcommerzValidationResult {
  status: string;
  tranId: string;
  valId: string;
  amountMinorUnits: number;
  currency: string;
  bankTranId?: string;
  cardType?: string;
  tranDate?: string;
}

export type SslcommerzFrontendReturnStatus = "success" | "failed" | "cancelled";

export function getSslcommerzBaseUrl(isLive: boolean): string {
  return isLive ? LIVE_BASE_URL : SANDBOX_BASE_URL;
}

export function getSslcommerzConfig(): SslcommerzConfig {
  if (!env.sslcommerzStoreId || !env.sslcommerzStorePassword) {
    throw new AppError(
      "SSLCommerz payment gateway is not configured on the server.",
      503,
      "PAYMENT_GATEWAY_NOT_CONFIGURED",
    );
  }

  const backendUrl = (env.sslcommerzBackendUrl ?? `http://localhost:${env.port}`).replace(
    /\/+$/,
    "",
  );
  const configuredFrontend =
    env.sslcommerzFrontendUrl ??
    parseAllowedOrigins(env.clientUrl)[0] ??
    "http://localhost:3000";
  const frontendUrl = configuredFrontend.replace(/\/+$/, "");

  return {
    storeId: env.sslcommerzStoreId,
    storePassword: env.sslcommerzStorePassword,
    isLive: env.sslcommerzIsLive,
    backendUrl,
    frontendUrl,
  };
}

/**
 * Generates a unique SSLCommerz-compatible transaction ID (max 30 chars).
 */
export function generateSslcommerzTranId(paymentId: string): string {
  const shortId = paymentId.slice(-8).toUpperCase();
  const timePart = Date.now().toString(36).toUpperCase();
  const randPart = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `CS-${shortId}-${timePart}-${randPart}`.slice(0, 30);
}

/**
 * Converts integer minor units (e.g. cents/paisa) to SSLCommerz decimal string.
 */
export function minorUnitsToMajorAmount(amountMinorUnits: number): string {
  if (!Number.isSafeInteger(amountMinorUnits) || amountMinorUnits <= 0) {
    throw new AppError(
      "Invalid payment amount for checkout.",
      400,
      "INVALID_PAYMENT_AMOUNT",
    );
  }
  return (amountMinorUnits / 100).toFixed(2);
}

/**
 * Strictly parses a decimal amount returned by SSLCommerz into safe integer minor units.
 */
export function majorAmountToMinorUnits(rawAmount: unknown): number | null {
  if (typeof rawAmount !== "string" && typeof rawAmount !== "number") {
    return null;
  }
  const normalized = String(rawAmount).trim();
  if (!/^\d+(?:\.\d{1,4})?$/.test(normalized)) {
    return null;
  }
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }
  const minor = Math.round(parsed * 100);
  if (!Number.isSafeInteger(minor)) {
    return null;
  }
  return minor;
}

/**
 * Ensures SSLCommerz returned a valid HTTPS gateway redirect URL matching
 * the exact official SSLCommerz hostname allowlist (no substring checks,
 * credentials, or non-standard ports).
 */
export function validateSslcommerzRedirectUrl(
  rawUrl: unknown,
  options?: { isLive?: boolean },
): string {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new AppError(
      "Payment gateway did not return a checkout URL.",
      502,
      "PAYMENT_GATEWAY_INVALID_RESPONSE",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError(
      "Payment gateway returned an invalid checkout URL.",
      502,
      "PAYMENT_GATEWAY_INVALID_RESPONSE",
    );
  }

  if (parsed.protocol !== "https:") {
    throw new AppError(
      "Payment gateway checkout URL must use HTTPS.",
      502,
      "PAYMENT_GATEWAY_INVALID_RESPONSE",
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new AppError(
      "Payment gateway checkout URL must not contain embedded credentials.",
      502,
      "PAYMENT_GATEWAY_INVALID_RESPONSE",
    );
  }

  if (parsed.port !== "") {
    throw new AppError(
      "Payment gateway checkout URL must use the standard HTTPS port.",
      502,
      "PAYMENT_GATEWAY_INVALID_RESPONSE",
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  const isAllowed =
    options?.isLive !== undefined
      ? hostname === (options.isLive ? LIVE_HOST : SANDBOX_HOST)
      : ALLOWED_SSLCOMMERZ_REDIRECT_HOSTS.has(hostname);

  if (!isAllowed) {
    throw new AppError(
      "Payment gateway returned an untrusted checkout hostname.",
      502,
      "PAYMENT_GATEWAY_INVALID_RESPONSE",
    );
  }

  return parsed.toString();
}

export function buildFrontendPaymentReturnUrl(options: {
  status: SslcommerzFrontendReturnStatus;
  tranId?: string;
  frontendUrl?: string;
}): string {
  const baseOrigin = (
    options.frontendUrl ??
    env.sslcommerzFrontendUrl ??
    parseAllowedOrigins(env.clientUrl)[0] ??
    "http://localhost:3000"
  ).replace(/\/+$/, "");

  const params = new URLSearchParams({ status: options.status });
  if (options.tranId && options.tranId.trim().length > 0) {
    params.set("tranId", options.tranId.trim());
  }
  return `${baseOrigin}/payment/result?${params.toString()}`;
}

export async function initiateSslcommerzSession(
  input: SslcommerzInitRequest,
): Promise<SslcommerzInitResult> {
  const baseUrl = getSslcommerzBaseUrl(input.config.isLive);
  const endpoint = `${baseUrl}/gwprocess/v4/api.php`;

  const body = new URLSearchParams({
    store_id: input.config.storeId,
    store_passwd: input.config.storePassword,
    total_amount: minorUnitsToMajorAmount(input.amountMinorUnits),
    currency: input.currency.toUpperCase(),
    tran_id: input.tranId,
    success_url: `${input.config.backendUrl}/api/payments/sslcommerz/success`,
    fail_url: `${input.config.backendUrl}/api/payments/sslcommerz/fail`,
    cancel_url: `${input.config.backendUrl}/api/payments/sslcommerz/cancel`,
    ipn_url: `${input.config.backendUrl}/api/payments/sslcommerz/ipn`,
    shipping_method: "NO",
    product_name: input.productName.slice(0, 100),
    product_category: "Healthcare",
    product_profile: "non-physical-goods",
    cus_name: input.customerName.trim().slice(0, 50) || "CareSync Patient",
    cus_email: input.customerEmail.trim().slice(0, 50),
    cus_add1: "Dhaka",
    cus_city: "Dhaka",
    cus_postcode: "1205",
    cus_country: "Bangladesh",
    cus_phone: input.customerPhone.trim().slice(0, 20) || "01700000000",
  });

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
  } catch (error) {
    const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new AppError(
      isTimeout
        ? "Payment gateway request timed out. Please try again."
        : "Unable to connect to SSLCommerz payment gateway.",
      isTimeout ? 504 : 502,
      isTimeout ? "PAYMENT_GATEWAY_TIMEOUT" : "PAYMENT_GATEWAY_UNAVAILABLE",
    );
  }

  if (!response.ok) {
    throw new AppError(
      "SSLCommerz rejected the payment initiation request.",
      502,
      "PAYMENT_GATEWAY_ERROR",
    );
  }

  let data: Record<string, unknown>;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new AppError(
      "Payment gateway returned an unreadable response.",
      502,
      "PAYMENT_GATEWAY_INVALID_RESPONSE",
    );
  }

  const apiStatus = typeof data["status"] === "string" ? data["status"].toUpperCase() : "";
  if (apiStatus !== "SUCCESS") {
    throw new AppError(
      typeof data["failedreason"] === "string" && data["failedreason"].trim().length > 0
        ? "Unable to start SSLCommerz checkout session. Please verify gateway settings."
        : "SSLCommerz could not initialize the checkout session.",
      502,
      "PAYMENT_GATEWAY_INIT_FAILED",
    );
  }

  const gatewayUrl = validateSslcommerzRedirectUrl(data["GatewayPageURL"], {
    isLive: input.config.isLive,
  });
  const sessionKey =
    typeof data["sessionkey"] === "string" && data["sessionkey"].trim().length > 0
      ? data["sessionkey"].trim()
      : undefined;

  return {
    gatewayUrl,
    ...(sessionKey ? { sessionKey } : {}),
  };
}

/**
 * Verifies a transaction directly with SSLCommerz's server-to-server Validation API.
 * Never trust browser redirect query/body parameters without calling this first.
 */
export async function validateSslcommerzTransaction(
  valId: string,
  config: SslcommerzConfig,
): Promise<SslcommerzValidationResult> {
  const trimmedValId = valId.trim();
  if (!trimmedValId) {
    throw new AppError("Missing payment validation ID.", 400, "INVALID_VAL_ID");
  }

  const baseUrl = getSslcommerzBaseUrl(config.isLive);
  const params = new URLSearchParams({
    val_id: trimmedValId,
    store_id: config.storeId,
    store_passwd: config.storePassword,
    format: "json",
  });

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/validator/api/validationserverAPI.php?${params.toString()}`, {
      method: "GET",
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    });
  } catch (error) {
    const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new AppError(
      isTimeout
        ? "Payment verification request timed out."
        : "Unable to reach SSLCommerz verification service.",
      isTimeout ? 504 : 502,
      isTimeout ? "PAYMENT_GATEWAY_TIMEOUT" : "PAYMENT_GATEWAY_UNAVAILABLE",
    );
  }

  if (!response.ok) {
    throw new AppError(
      "SSLCommerz transaction verification failed.",
      502,
      "PAYMENT_VERIFICATION_FAILED",
    );
  }

  let data: Record<string, unknown>;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new AppError(
      "Payment verification service returned an unreadable response.",
      502,
      "PAYMENT_VERIFICATION_FAILED",
    );
  }

  const status = typeof data["status"] === "string" ? data["status"].toUpperCase() : "";
  const tranId = typeof data["tran_id"] === "string" ? data["tran_id"].trim() : "";
  const responseValId = typeof data["val_id"] === "string" ? data["val_id"].trim() : trimmedValId;
  const currencyRaw =
    typeof data["currency_type"] === "string" && data["currency_type"].trim().length > 0
      ? data["currency_type"]
      : typeof data["currency"] === "string"
        ? data["currency"]
        : "";
  const currency = currencyRaw.trim().toUpperCase();
  const amountMinorUnits = majorAmountToMinorUnits(data["amount"]);

  if (amountMinorUnits === null) {
    throw new AppError(
      "SSLCommerz returned an invalid transaction amount.",
      409,
      "PAYMENT_AMOUNT_MISMATCH",
    );
  }

  if (!tranId || !currency) {
    throw new AppError(
      "SSLCommerz verification response is incomplete.",
      502,
      "PAYMENT_VERIFICATION_FAILED",
    );
  }

  return {
    status,
    tranId,
    valId: responseValId,
    amountMinorUnits,
    currency,
    ...(typeof data["bank_tran_id"] === "string" ? { bankTranId: data["bank_tran_id"] } : {}),
    ...(typeof data["card_type"] === "string" ? { cardType: data["card_type"] } : {}),
    ...(typeof data["tran_date"] === "string" ? { tranDate: data["tran_date"] } : {}),
  };
}
