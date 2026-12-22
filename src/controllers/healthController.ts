import type { RequestHandler } from "express";
import { getDatabaseStatus } from "../config/database";
import { env } from "../config/env";
import type { ApiSuccessResponse, HealthCheckData } from "../types/api";

export const getHealthStatus: RequestHandler = (_req, res) => {
  const databaseStatus = getDatabaseStatus();
  const isHealthy = databaseStatus === "connected";

  const payload: ApiSuccessResponse<HealthCheckData> = {
    success: true,
    message: isHealthy
      ? "CareSync API is running."
      : "CareSync API is running, but database is not connected.",
    data: {
      status: isHealthy ? "ok" : "degraded",
      service: "caresync-server",
      environment: env.nodeEnv,
      database: {
        status: databaseStatus,
      },
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    },
  };

  res.status(isHealthy ? 200 : 503).json(payload);
};
