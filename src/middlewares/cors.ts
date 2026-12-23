import type { RequestHandler } from "express";
import { env } from "../config/env";
import { AppError } from "../utils/appError";

const ALLOWED_METHODS = "GET,POST,PUT,PATCH,DELETE,OPTIONS";
const ALLOWED_HEADERS = "Content-Type,Authorization";

const SSLCOMMERZ_CALLBACK_PATHS: ReadonlySet<string> = new Set([
  "/api/payments/sslcommerz/success",
  "/api/payments/sslcommerz/fail",
  "/api/payments/sslcommerz/cancel",
  "/api/payments/sslcommerz/ipn",
]);

const SSLCOMMERZ_CALLBACK_METHODS: ReadonlySet<string> = new Set(["GET", "POST"]);

function normalizePathname(rawPath: string | undefined): string {
  if (!rawPath) {
    return "";
  }
  const pathWithoutQuery = rawPath.split("?", 1)[0] ?? "";
  if (pathWithoutQuery === "/") {
    return "/";
  }
  return pathWithoutQuery.replace(/\/+$/, "");
}

function isSslcommerzCallbackRequest(method: string, path: string | undefined): boolean {
  return (
    SSLCOMMERZ_CALLBACK_METHODS.has(method.toUpperCase()) &&
    SSLCOMMERZ_CALLBACK_PATHS.has(normalizePathname(path))
  );
}

export function parseAllowedOrigins(rawClientUrl: string): string[] {
  return rawClientUrl
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter((origin) => origin.length > 0 && !origin.includes("*"));
}

/**
 * Restrictive CORS using CLIENT_URL. Comma-separated origins are supported and
 * wildcard "*" is never emitted. Requests carrying a disallowed Origin are
 * rejected for EVERY method (including plain GET/POST), so a disallowed origin
 * cannot bypass the policy by avoiding the OPTIONS preflight.
 *
 * Requests without an Origin header (curl, server-to-server, same-origin) are
 * unaffected.
 *
 * Exact SSLCommerz gateway callback & IPN endpoints (GET/POST only) bypass the
 * strict Origin rejection so cross-site gateway form redirects can reach the
 * server-side verification controllers. No Access-Control-Allow-Origin header
 * is emitted for bypassed gateway requests.
 */
export const corsMiddleware: RequestHandler = (req, res, next) => {
  if (isSslcommerzCallbackRequest(req.method, req.path)) {
    res.setHeader("Vary", "Origin");
    next();
    return;
  }

  const originHeader = req.headers.origin;

  if (!originHeader) {
    res.setHeader("Vary", "Origin");
    next();
    return;
  }

  const normalizedOrigin = originHeader.trim().replace(/\/+$/, "");
  const isAllowed = parseAllowedOrigins(env.clientUrl).includes(normalizedOrigin);

  res.setHeader("Vary", "Origin");

  if (!isAllowed) {
    next(new AppError("Origin is not allowed by CORS policy.", 403, "CORS_ORIGIN_FORBIDDEN"));
    return;
  }

  res.setHeader("Access-Control-Allow-Origin", normalizedOrigin);
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Methods", ALLOWED_METHODS);
  res.setHeader("Access-Control-Allow-Headers", ALLOWED_HEADERS);

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  next();
};
