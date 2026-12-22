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

function registerConnectionListeners(): void {
  if (listenersRegistered) {
    return;
  }

  mongoose.connection.on("connected", () => {
    console.log("[CareSync] MongoDB connected.");
  });

  mongoose.connection.on("disconnected", () => {
    console.log("[CareSync] MongoDB disconnected.");
  });

  mongoose.connection.on("error", (error: Error) => {
    console.error("[CareSync] MongoDB connection error:", error.message);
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

  registerConnectionListeners();

  mongoose.set("strictQuery", true);

  try {
    await mongoose.connect(env.mongodbUri, {
      serverSelectionTimeoutMS: 10000,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown database connection error.";
    throw new Error(`Failed to connect to MongoDB: ${message}`);
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 0) {
    return;
  }

  await mongoose.connection.close();
}
