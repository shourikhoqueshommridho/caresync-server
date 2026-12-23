import type { Express, Request, Response } from "express";

interface ServerlessModules {
  app: Express;
  connectDatabase: () => Promise<void>;
}

let cachedModules: ServerlessModules | null = null;
let modulesLoadPromise: Promise<ServerlessModules> | null = null;

function sanitizeErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error ? error.message : "Unexpected serverless error.";
  return raw.replace(/mongodb(?:\+srv)?:\/\/[^\s"']+/gi, "[REDACTED_MONGODB_URI]");
}

function logServerlessEvent(
  level: "log" | "error",
  event: string,
  meta: Record<string, string | number | boolean> = {},
): void {
  const payload = JSON.stringify({
    scope: "caresync-vercel",
    event,
    ...meta,
    timestamp: new Date().toISOString(),
  });
  console[level](payload);
}

interface AppModuleExports {
  default: Express;
}

interface DatabaseModuleExports {
  connectDatabase: () => Promise<void>;
}

function isExpressApp(value: unknown): value is Express {
  return (
    typeof value === "function" &&
    "use" in value &&
    typeof value.use === "function"
  );
}

function extractExpressApp(
  mod: AppModuleExports | { default: AppModuleExports },
): Express {
  if (isExpressApp(mod.default)) {
    return mod.default;
  }
  if (
    typeof mod.default === "object" &&
    mod.default !== null &&
    "default" in mod.default &&
    isExpressApp(mod.default.default)
  ) {
    return mod.default.default;
  }
  throw new Error("Failed to resolve Express default export from src/app.");
}

function extractConnectDatabase(
  mod: DatabaseModuleExports | { default: DatabaseModuleExports },
): () => Promise<void> {
  if ("connectDatabase" in mod && typeof mod.connectDatabase === "function") {
    return mod.connectDatabase;
  }
  if (
    "default" in mod &&
    typeof mod.default === "object" &&
    mod.default !== null &&
    "connectDatabase" in mod.default &&
    typeof mod.default.connectDatabase === "function"
  ) {
    return mod.default.connectDatabase;
  }
  throw new Error(
    "Failed to resolve connectDatabase export from src/config/database.",
  );
}

async function loadServerlessModules(): Promise<ServerlessModules> {
  if (cachedModules) {
    return cachedModules;
  }

  if (!modulesLoadPromise) {
    logServerlessEvent("log", "serverless_init_start", {
      nodeVersion: process.version,
      nodeEnv: process.env["NODE_ENV"] ?? "unset",
    });

    modulesLoadPromise = Promise.all([
      import("../src/app.js"),
      import("../src/config/database.js"),
    ])
      .then(([appModule, databaseModule]) => {
        const modules: ServerlessModules = {
          app: extractExpressApp(appModule),
          connectDatabase: extractConnectDatabase(databaseModule),
        };
        cachedModules = modules;
        logServerlessEvent("log", "serverless_init_success");
        return modules;
      })
      .catch((error: unknown) => {
        modulesLoadPromise = null;
        logServerlessEvent("error", "serverless_init_failure", {
          errorName: error instanceof Error ? error.name : "UnknownError",
          message: sanitizeErrorMessage(error),
        });
        throw error;
      });
  }

  return modulesLoadPromise;
}

function invokeExpressApp(
  app: Express,
  req: Request,
  res: Response,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;

    const cleanup = (): void => {
      res.off("finish", onFinish);
      res.off("close", onClose);
      res.off("error", onError);
    };

    const settleResolve = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve();
    };

    const settleReject = (error: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error);
    };

    const onFinish = (): void => {
      settleResolve();
    };

    const onClose = (): void => {
      if (res.writableFinished) {
        settleResolve();
      } else {
        settleReject(new Error("Response closed before finishing."));
      }
    };

    const onError = (error: unknown): void => {
      settleReject(error);
    };

    res.once("finish", onFinish);
    res.once("close", onClose);
    res.once("error", onError);

    try {
      app(req, res);
    } catch (error) {
      settleReject(error);
    }
  });
}

function sendJsonError(
  res: Response,
  statusCode: number,
  message: string,
  code: string,
): void {
  if (res.headersSent || res.writableEnded) {
    return;
  }
  res.status(statusCode).json({
    success: false,
    message,
    error: { code },
  });
}

/**
 * Vercel serverless entry point for the CareSync Express API.
 * Lazily loads the Express app and database utility so cold-start configuration
 * errors are logged safely instead of crashing with FUNCTION_INVOCATION_FAILED,
 * reuses the MongoDB connection across warm invocations, and awaits response
 * completion before resolving the serverless handler.
 */
export default async function handler(req: Request, res: Response): Promise<void> {
  let modules: ServerlessModules;
  try {
    modules = await loadServerlessModules();
  } catch (error) {
    logServerlessEvent("error", "serverless_handler_init_error", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      message: sanitizeErrorMessage(error),
    });
    sendJsonError(
      res,
      500,
      "Service initialization failed. Check server configuration logs.",
      "SERVER_INIT_FAILED",
    );
    return;
  }

  try {
    await modules.connectDatabase();
  } catch (error) {
    logServerlessEvent("error", "serverless_database_unavailable", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      message: sanitizeErrorMessage(error),
    });
    sendJsonError(
      res,
      503,
      "Service temporarily unavailable. Please try again shortly.",
      "DATABASE_UNAVAILABLE",
    );
    return;
  }

  try {
    await invokeExpressApp(modules.app, req, res);
  } catch (error) {
    logServerlessEvent("error", "serverless_unexpected_runtime_error", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      message: sanitizeErrorMessage(error),
    });
    sendJsonError(
      res,
      500,
      "An unexpected error occurred.",
      "INTERNAL_SERVER_ERROR",
    );
  }
}
