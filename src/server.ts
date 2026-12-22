import http from "node:http";
import app from "./app";
import { connectDatabase, disconnectDatabase } from "./config/database";
import { env } from "./config/env";
import { cleanupExpiredReservations } from "./services/reservationCleanupService";

const CLEANUP_INTERVAL_MS = 60_000;

const server = http.createServer(app);
let isShuttingDown = false;
let cleanupTimer: ReturnType<typeof setInterval> | null = null;
let cleanupInFlight = false;

async function runCleanupSweep(): Promise<void> {
  if (cleanupInFlight) {
    return;
  }
  cleanupInFlight = true;
  try {
    const result = await cleanupExpiredReservations();
    if (result.expiredAppointments > 0 || result.releasedOrphanedSlots > 0) {
      console.log(
        `[CareSync] Reservation cleanup: expired=${result.expiredAppointments}, releasedOrphaned=${result.releasedOrphanedSlots}`,
      );
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown reservation cleanup error.";
    console.error(`[CareSync] Reservation cleanup error: ${message}`);
  } finally {
    cleanupInFlight = false;
  }
}

async function startServer(): Promise<void> {
  try {
    await connectDatabase();

    // Recover any expired or orphaned reservations left before restart.
    await runCleanupSweep();

    cleanupTimer = setInterval(() => {
      void runCleanupSweep();
    }, CLEANUP_INTERVAL_MS);
    cleanupTimer.unref();

    server.listen(env.port, () => {
      console.log(
        `[CareSync] Server running in ${env.nodeEnv} mode on http://localhost:${env.port}`,
      );
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown startup error.";
    console.error(`[CareSync] Startup aborted. ${message}`);
    process.exit(1);
  }
}

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.syscall !== "listen") {
    console.error("[CareSync] Server error:", error);
    process.exit(1);
  }

  switch (error.code) {
    case "EACCES":
      console.error(`[CareSync] Port ${env.port} requires elevated privileges.`);
      process.exit(1);
      break;
    case "EADDRINUSE":
      console.error(`[CareSync] Port ${env.port} is already in use.`);
      process.exit(1);
      break;
    default:
      console.error("[CareSync] Failed to start server:", error);
      process.exit(1);
  }
});

async function handleShutdown(signal: string): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  if (cleanupTimer !== null) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }

  console.log(`[CareSync] Received ${signal}. Shutting down gracefully...`);

  const closeHttpServer = (): Promise<void> =>
    new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => {
        console.log("[CareSync] HTTP server closed.");
        resolve();
      });
    });

  try {
    await closeHttpServer();
    await disconnectDatabase();
    process.exit(0);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown shutdown error.";
    console.error(`[CareSync] Error during shutdown: ${message}`);
    process.exit(1);
  }
}

process.on("SIGINT", () => {
  void handleShutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void handleShutdown("SIGTERM");
});

void startServer();
