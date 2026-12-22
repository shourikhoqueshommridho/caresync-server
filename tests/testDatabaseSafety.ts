/**
 * Strict isolation helper for MongoDB integration tests.
 *
 * Guarantees:
 * - Exclusively accepts CARESYNC_TEST_MONGODB_URI (never reads or falls back to MONGODB_URI).
 * - Never prints, logs, or includes connection strings or credentials in error messages.
 * - Rejects any URI whose path database name does not clearly identify a dedicated test database.
 * - Uses a unique per-run database name matching `caresync_test_<pid>_<timestamp>`.
 */

export interface TestDbNameValidation {
  valid: boolean;
  reason?: string;
}

export interface ValidatedTestMongoConfig {
  uri: string;
  targetDbName: string;
  uriDbName: string | null;
}

const MONGO_SCHEME_REGEX = /^mongodb(?:\+srv)?:\/\//i;
const SAFE_DB_NAME_REGEX = /^[a-zA-Z0-9_-]+$/;

export function extractDatabaseNameFromUri(uri: string): string | null {
  const withoutScheme = uri.replace(MONGO_SCHEME_REGEX, "");
  const slashIndex = withoutScheme.indexOf("/");
  if (slashIndex === -1) {
    return null;
  }

  const pathAndQuery = withoutScheme.slice(slashIndex + 1);
  const queryIndex = pathAndQuery.indexOf("?");
  const rawDbName = (queryIndex === -1 ? pathAndQuery : pathAndQuery.slice(0, queryIndex)).trim();
  if (rawDbName.length === 0) {
    return null;
  }

  try {
    return decodeURIComponent(rawDbName);
  } catch {
    return rawDbName;
  }
}

export function validateTestDatabaseName(dbName: string): TestDbNameValidation {
  const trimmed = dbName.trim();
  if (trimmed.length === 0) {
    return { valid: false, reason: "Database name is empty." };
  }

  if (!SAFE_DB_NAME_REGEX.test(trimmed)) {
    return { valid: false, reason: "Database name contains unsupported characters." };
  }

  const lower = trimmed.toLowerCase();
  if (lower.includes("prod")) {
    return {
      valid: false,
      reason: "Database name appears to reference a production database.",
    };
  }

  const isDedicatedCareSyncTestDb =
    lower === "caresync_test" || (lower.startsWith("caresync_") && lower.includes("test"));

  if (!isDedicatedCareSyncTestDb) {
    return {
      valid: false,
      reason:
        "Database name must clearly identify a dedicated CareSync test database (e.g., caresync_test).",
    };
  }

  return { valid: true };
}

export function resolveTestMongoConfig(
  rawUri: string | undefined,
  options: { pid?: number; now?: number } = {},
): ValidatedTestMongoConfig | null {
  const uri = rawUri?.trim();
  if (!uri) {
    return null;
  }

  if (!MONGO_SCHEME_REGEX.test(uri)) {
    throw new Error(
      "CARESYNC_TEST_MONGODB_URI must use the mongodb:// or mongodb+srv:// protocol.",
    );
  }

  const uriDbName = extractDatabaseNameFromUri(uri);
  if (uriDbName !== null) {
    const uriValidation = validateTestDatabaseName(uriDbName);
    if (!uriValidation.valid) {
      throw new Error(
        `Refusing to run integration tests against database "${uriDbName}": ${uriValidation.reason}`,
      );
    }
  }

  const pid = options.pid ?? process.pid;
  const now = options.now ?? Date.now();
  const targetDbName = `caresync_test_${pid}_${now}`;
  const targetValidation = validateTestDatabaseName(targetDbName);
  if (!targetValidation.valid) {
    throw new Error(`Invalid generated test database name: ${targetValidation.reason}`);
  }

  return {
    uri,
    targetDbName,
    uriDbName,
  };
}

export function shouldDropTestDatabase(dbName: string): boolean {
  return validateTestDatabaseName(dbName).valid;
}
