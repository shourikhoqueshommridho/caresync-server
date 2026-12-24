import crypto from "node:crypto";
import { Router, type RequestHandler } from "express";
import { env } from "../config/env";
import {
  cleanupExpiredReservations,
  type CleanupResult,
} from "../services/reservationCleanupService";

export interface CronCleanupHandlerDeps {
  /** Injectable secret reader for deterministic unit tests; defaults to env.cronSecret. */
  getCronSecret?: (() => string | undefined) | undefined;
  /** Injectable cleanup runner for deterministic unit tests; defaults to cleanupExpiredReservations. */
  runCleanup?: (() => Promise<CleanupResult>) | undefined;
}

const BEARER_PREFIX = "Bearer ";

/**
 * Verifies an `Authorization: Bearer <secret>` header using a constant-time
 * comparison on equal-length UTF-8 buffers without leaking partial matches.
 */
export function verifyCronBearerToken(
  authorizationHeader: string | undefined,
  expectedSecret: string,
): boolean {
  if (
    typeof authorizationHeader !== "string" ||
    !authorizationHeader.startsWith(BEARER_PREFIX)
  ) {
    return false;
  }

  const token = authorizationHeader.slice(BEARER_PREFIX.length);
  if (token.length === 0 || /\s/.test(token)) {
    return false;
  }

  const provided = Buffer.from(token, "utf8");
  const expected = Buffer.from(expectedSecret, "utf8");

  if (provided.length !== expected.length) {
    return false;
  }

  return crypto.timingSafeEqual(provided, expected);
}

/**
 * Builds the Express handler for Vercel Cron reservation cleanup.
 * In Vercel deployments, Vercel Cron is the scheduler (configured in
 * `vercel.json`); traditional long-running Node servers continue to use the
 * interval in `src/server.ts`.
 */
export function createReservationCleanupCronHandler(
  deps: CronCleanupHandlerDeps = {},
): RequestHandler {
  const getCronSecret = deps.getCronSecret ?? (() => env.cronSecret);
  const runCleanup = deps.runCleanup ?? (() => cleanupExpiredReservations());

  return async (req, res) => {
    const cronSecret = getCronSecret();
    if (!cronSecret || cronSecret.length === 0) {
      res.status(503).json({
        success: false,
        message: "Scheduled cleanup is not configured.",
        error: { code: "CRON_NOT_CONFIGURED" },
      });
      return;
    }

    const authHeader =
      typeof req.headers.authorization === "string"
        ? req.headers.authorization
        : undefined;

    if (!verifyCronBearerToken(authHeader, cronSecret)) {
      res.status(401).json({
        success: false,
        message: "Unauthorized.",
        error: { code: "UNAUTHORIZED" },
      });
      return;
    }

    try {
      const result = await runCleanup();
      res.status(200).json({
        success: true,
        data: {
          expiredAppointments: result.expiredAppointments,
          releasedOrphanedSlots: result.releasedOrphanedSlots,
        },
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          scope: "caresync-cron",
          event: "reservation_cleanup_failed",
          errorName: error instanceof Error ? error.name : "UnknownError",
          timestamp: new Date().toISOString(),
        }),
      );
      res.status(500).json({
        success: false,
        message: "Reservation cleanup failed.",
        error: { code: "CLEANUP_FAILED" },
      });
    }
  };
}

const cronRoutes = Router();

cronRoutes.get("/reservation-cleanup", createReservationCleanupCronHandler());

export default cronRoutes;
