/// <reference path="./types/express.d.ts" />
import express, { type Express } from "express";
import { env } from "./config/env";
import { corsMiddleware } from "./middlewares/cors";
import { errorHandler } from "./middlewares/errorHandler";
import { notFoundHandler } from "./middlewares/notFound";
import apiRouter from "./routes";
import type { ApiSuccessResponse } from "./types/api";

const app: Express = express();

app.disable("x-powered-by");
app.set("trust proxy", env.trustProxy);

export function isAvatarUploadRequest(method: string, path: string): boolean {
  return (
    method.toUpperCase() === "POST" &&
    path.replace(/\/+$/, "").toLowerCase() === "/api/profile/me/avatar"
  );
}

// Request parsing & CORS
// Keep the strict 1mb JSON limit globally; exempt only POST /api/profile/me/avatar,
// which applies its own auth/rate-limit-gated 3mb JSON parser for 2mb images.
const defaultJsonParser = express.json({ limit: "1mb" });
app.use((req, res, next) => {
  if (isAvatarUploadRequest(req.method, req.path)) {
    next();
    return;
  }
  defaultJsonParser(req, res, next);
});
app.use(express.urlencoded({ extended: true }));
app.use(corsMiddleware);

// Root welcome endpoint
app.get("/", (_req, res) => {
  const payload: ApiSuccessResponse<{
    service: string;
    environment: string;
    health: string;
  }> = {
    success: true,
    message: "Welcome to the CareSync API.",
    data: {
      service: "caresync-server",
      environment: env.nodeEnv,
      health: "/api/health",
    },
  };

  res.status(200).json(payload);
});

// Version-ready API routes
app.use("/api", apiRouter);

// 404 & centralized error handling (Express 5 compatible)
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
