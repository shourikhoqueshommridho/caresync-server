/**
 * Safe, idempotent legacy Slot/Appointment backfill.
 *
 *   npm run migrate:legacy                 # DRY RUN — read-only, default
 *   ALLOW_MIGRATION=1 npm run migrate:legacy -- --apply
 *
 * Safety rules enforced here:
 *  - no collection or document is ever deleted;
 *  - no index is ever created, dropped, or modified;
 *  - writes require BOTH `--apply` and ALLOW_MIGRATION=1;
 *  - every write is a conditional $set on a single document, so rerunning is safe;
 *  - documents that cannot be derived safely are reported, never guessed at.
 */
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import {
  analyzeAppointmentSlotIndexes,
  buildBackfillPlan,
  isDryRunPlanUnchanged,
  type BackfillPlan,
  type IndexSpec,
  type RawDocument,
} from "./backfillPlanner";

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

function printSummary(plan: BackfillPlan, mode: string): void {
  const summary = {
    mode,
    slots: {
      scanned: plan.slots.scanned,
      toUpdate: plan.slots.updates.length,
      alreadyValid: plan.slots.alreadyValid,
      needsManualReview: plan.slots.issues.length,
    },
    appointments: {
      scanned: plan.appointments.scanned,
      toUpdate: plan.appointments.updates.length,
      alreadyValid: plan.appointments.alreadyValid,
      needsManualReview: plan.appointments.issues.length,
    },
  };
  console.log("=== CareSync legacy backfill summary ===");
  console.log(JSON.stringify(summary, null, 2));
  const issues = [...plan.slots.issues, ...plan.appointments.issues];
  if (issues.length > 0) {
    console.log("=== Documents that could not be migrated safely (manual review) ===");
    console.log(JSON.stringify(issues, null, 2));
  }
}

async function readPlan(db: mongoose.mongo.Db): Promise<BackfillPlan> {
  const slots = (await db
    .collection("slots")
    .find({})
    .toArray()) as unknown as RawDocument[];
  const appointments = (await db
    .collection("appointments")
    .find({})
    .toArray()) as unknown as RawDocument[];
  return buildBackfillPlan(slots, appointments);
}

async function reportIndexes(db: mongoose.mongo.Db): Promise<void> {
  const rawIndexes = await db.collection("appointments").indexes();
  const indexes: IndexSpec[] = rawIndexes.map((index) => ({
    name: index.name,
    key: index.key as Record<string, 1 | -1>,
    unique: index.unique,
    partialFilterExpression: index.partialFilterExpression,
  }));
  const analysis = analyzeAppointmentSlotIndexes(indexes);
  console.log("=== Index compatibility (report only; nothing was changed) ===");
  console.log(JSON.stringify(analysis, null, 2));
}

async function main(): Promise<void> {
  loadLocalEnvFile();

  const apply = process.argv.includes("--apply");
  const allowed = process.env["ALLOW_MIGRATION"] === "1";
  if (apply && !allowed) {
    throw new Error(
      "Refusing to apply writes: set ALLOW_MIGRATION=1 for the target database and re-run with --apply.",
    );
  }

  const uri = process.env["MONGODB_URI"]?.trim();
  if (!uri) {
    throw new Error("MONGODB_URI is required to run the migration.");
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("MongoDB database handle is unavailable.");
  }

  try {
    console.log(`Target database: ${db.databaseName}`);
    const before = await readPlan(db);
    printSummary(before, apply ? "APPLY" : "DRY RUN");
    await reportIndexes(db);

    if (!apply) {
      console.log("Dry run complete. No documents or indexes were modified.");
      return;
    }

    for (const update of before.slots.updates) {
      await db.collection("slots").updateOne(
        { _id: new mongoose.Types.ObjectId(update.id) },
        { $set: update.set },
        { upsert: false },
      );
    }
    for (const update of before.appointments.updates) {
      await db.collection("appointments").updateOne(
        { _id: new mongoose.Types.ObjectId(update.id) },
        { $set: update.set },
        { upsert: false },
      );
    }

    const after = await readPlan(db);
    printSummary(after, "POST-APPLY VERIFICATION");
    console.log(
      isDryRunPlanUnchanged(after)
        ? "Idempotency verified: a second planning pass produced no further updates."
        : "WARNING: a second planning pass still reports updates. Investigate before rerunning.",
    );
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[migrateLegacy] Aborted: ${message}`);
    process.exitCode = 1;
  });
}
