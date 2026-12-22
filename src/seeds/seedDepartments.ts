/**
 * Safe, idempotent department seeding script for CareSync.
 *
 *   npm run seed:departments
 *
 * Safety rules:
 *  - loads local .env without printing secrets or connection URIs;
 *  - creates only missing required departments;
 *  - reactivates inactive required departments while preserving IDs and doctor references;
 *  - never deletes or modifies unrelated departments.
 */
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import {
  createMongooseDepartmentSeedStore,
  seedRequiredDepartments,
} from "./departments";

function loadLocalEnvFile(): void {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) {
    return;
  }
  for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }
    const separator = line.indexOf("=");
    if (separator === -1) {
      continue;
    }
    const key = line.slice(0, separator).trim();
    if (key.length === 0 || process.env[key] !== undefined) {
      continue;
    }
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

async function main(): Promise<void> {
  loadLocalEnvFile();

  const uri = process.env["MONGODB_URI"]?.trim();
  if (!uri) {
    throw new Error("MONGODB_URI is required to seed departments.");
  }

  mongoose.set("strictQuery", true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("MongoDB database handle is unavailable.");
  }

  try {
    console.log(`Target database: ${db.databaseName}`);
    const summary = await seedRequiredDepartments(createMongooseDepartmentSeedStore());
    console.log("=== CareSync department seed summary ===");
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[seedDepartments] Aborted: ${message}`);
    process.exitCode = 1;
  });
}
