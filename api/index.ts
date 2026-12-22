import type { Request, Response } from "express";
import app from "../src/app";
import { connectDatabase } from "../src/config/database";

let connectionPromise: Promise<void> | null = null;

async function ensureDatabaseConnected(): Promise<void> {
  if (!connectionPromise) {
    connectionPromise = connectDatabase().catch((error: unknown) => {
      connectionPromise = null;
      throw error;
    });
  }
  await connectionPromise;
}

/**
 * Vercel serverless entry point for the CareSync Express API.
 * Reuses the existing Express app export (`src/app.ts`) without duplicating routes
 * and caches the MongoDB connection across warm invocations.
 */
export default async function handler(req: Request, res: Response): Promise<void> {
  try {
    await ensureDatabaseConnected();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Database connection failed.";
    console.error(`[CareSync][Vercel] MongoDB connection error: ${message}`);
    res.status(503).json({
      success: false,
      message: "Service temporarily unavailable. Please try again shortly.",
      error: { code: "DATABASE_UNAVAILABLE" },
    });
    return;
  }

  app(req, res);
}
