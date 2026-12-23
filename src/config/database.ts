import mongoose from "mongoose";
import { env } from "./env";

export type DatabaseConnectionStatus =
  | "disconnected"
  | "connected"
  | "connecting"
  | "disconnecting";

const READY_STATE_MAP: Record<number, DatabaseConnectionStatus> = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
};

let listenersRegistered = false;
let activeConnectionPromise: Promise<void> | null = null;

function sanitizeErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error ? error.message : "Unknown database connection error.";
  return raw.replace(/mongodb(?:\+srv)?:\/\/[^\s"']+/gi, "[REDACTED_MONGODB_URI]");
}

function logDatabaseEvent(
  level: "log" | "error",
  event: string,
  meta: Record<string, string | number | boolean> = {},
): void {
  const payload = JSON.stringify({
    scope: "caresync-database",
    event,
    ...meta,
    timestamp: new Date().toISOString(),
  });
  console[level](payload);
}

function registerConnectionListeners(): void {
  if (listenersRegistered) {
    return;
  }

  mongoose.connection.on("connected", () => {
    logDatabaseEvent("log", "mongodb_connected", {
      readyState: mongoose.connection.readyState,
    });
  });

  mongoose.connection.on("disconnected", () => {
    activeConnectionPromise = null;
    logDatabaseEvent("log", "mongodb_disconnected", {
      readyState: mongoose.connection.readyState,
    });
  });

  mongoose.connection.on("error", (error: Error) => {
    logDatabaseEvent("error", "mongodb_error", {
      errorName: error.name,
      message: sanitizeErrorMessage(error),
    });
  });

  listenersRegistered = true;
}

export function getDatabaseStatus(): DatabaseConnectionStatus {
  return READY_STATE_MAP[mongoose.connection.readyState] ?? "disconnected";
}

export async function connectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 1) {
    return;
  }

  if (activeConnectionPromise) {
    await activeConnectionPromise;
    return;
  }

  registerConnectionListeners();

  mongoose.set("strictQuery", true);

  const startedAt = Date.now();
  logDatabaseEvent("log", "mongodb_connect_attempt", {
    readyState: mongoose.connection.readyState,
  });

  activeConnectionPromise = mongoose
    .connect(env.mongodbUri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    })
    .then(() => {
      logDatabaseEvent("log", "mongodb_connect_success", {
        durationMs: Date.now() - startedAt,
        readyState: mongoose.connection.readyState,
      });
    })
    .catch((error: unknown) => {
      activeConnectionPromise = null;
      const sanitized = sanitizeErrorMessage(error);
      logDatabaseEvent("error", "mongodb_connect_failure", {
        durationMs: Date.now() - startedAt,
        errorName: error instanceof Error ? error.name : "UnknownError",
        message: sanitized,
      });
      throw new Error(`Failed to connect to MongoDB: ${sanitized}`);
    });

  await activeConnectionPromise;
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 0) {
    return;
  }

  await mongoose.connection.close();
}
