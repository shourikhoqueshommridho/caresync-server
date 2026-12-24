import fs from "node:fs";
import path from "node:path";

export type NodeEnvironment = "development" | "production" | "test";
export type CookieSameSite = "lax" | "strict" | "none";
export type TrustProxySetting =
  | boolean
  | number
  | "loopback"
  | "linklocal"
  | "uniquelocal";

export interface AppEnv {
  port: number;
  nodeEnv: NodeEnvironment;
  clientUrl: string;
  cookieSameSite: CookieSameSite;
  trustProxy: TrustProxySetting;
  googleClientId?: string;
  googleClientSecret?: string;
  googleCallbackUrl?: string;
  sslcommerzStoreId?: string;
  sslcommerzStorePassword?: string;
  sslcommerzIsLive: boolean;
  sslcommerzBackendUrl?: string;
  sslcommerzFrontendUrl?: string;
  mongodbUri: string;
  jwtAccessSecret: string;
  jwtAccessExpiresIn: string;
  jwtRefreshSecret: string;
  jwtRefreshExpiresIn: string;
  bcryptSaltRounds: number;
  /**
   * Legacy/reserved value. Refresh cookies are JWTs and are additionally
   * identified by a server-side SHA-256 hash, so no cookie signing key is used
   * today. Kept optional for backward compatibility with existing .env files.
   */
  cookieSecret?: string;
  reservationTtlMinutes: number;
  authRateLimitMax: number;
  authRateLimitWindowMs: number;
  refreshRateLimitMax: number;
  geminiApiKey?: string;
  geminiModel: string;
  geminiTimeoutMs: number;
  geminiMaxOutputTokens: number;
  aiRateLimitMax: number;
  aiRateLimitWindowMs: number;
  upstashRedisRestUrl?: string;
  upstashRedisRestToken?: string;
  cronSecret?: string;
  imgbbApiKey?: string;
}

const TOKEN_EXPIRY_PATTERN = /^\d+(ms|s|m|h|d|w|y)?$/;
const ALLOWED_SAME_SITE_VALUES = new Set<CookieSameSite>(["lax", "strict", "none"]);
const ALLOWED_TRUST_PROXY_KEYWORDS = new Set<"loopback" | "linklocal" | "uniquelocal">([
  "loopback",
  "linklocal",
  "uniquelocal",
]);

function loadLocalEnvFile(): void {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) {
    return;
  }

  const rawContent = fs.readFileSync(envPath, "utf8");
  for (const rawLine of rawContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }

    const separatorIndex = line.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    if (key.length === 0 || process.env[key] !== undefined) {
      continue;
    }

    let value = line.slice(separatorIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }
}

function parsePort(rawPort: string | undefined): number {
  if (!rawPort) {
    return 5000;
  }

  const parsed = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid PORT environment variable: "${rawPort}"`);
  }

  return parsed;
}

function parseNodeEnv(rawEnv: string | undefined): NodeEnvironment {
  if (rawEnv === "production" || rawEnv === "test" || rawEnv === "development") {
    return rawEnv;
  }
  return "development";
}

export function parseClientUrl(
  rawUrl: string | undefined,
  nodeEnv: NodeEnvironment,
): string {
  const trimmed = rawUrl?.trim();
  if (!trimmed || trimmed.length === 0) {
    if (nodeEnv === "production") {
      throw new Error(
        "Missing required environment variable: CLIENT_URL. In production, provide one or more exact allowed origins (comma-separated, no wildcards).",
      );
    }
    return "http://localhost:3000";
  }

  const origins = trimmed
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter((origin) => origin.length > 0);

  if (origins.length === 0) {
    if (nodeEnv === "production") {
      throw new Error(
        "Invalid CLIENT_URL: must contain at least one valid origin URL in production.",
      );
    }
    return "http://localhost:3000";
  }

  const normalized: string[] = [];
  for (const origin of origins) {
    if (origin.includes("*")) {
      throw new Error(
        `Invalid CLIENT_URL entry "${origin}": wildcard origins are not allowed with credentialed CORS.`,
      );
    }

    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(
        `Invalid CLIENT_URL entry "${origin}": expected a valid http:// or https:// origin URL.`,
      );
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(
        `Invalid CLIENT_URL entry "${origin}": only http:// and https:// protocols are allowed.`,
      );
    }

    normalized.push(parsed.origin);
  }

  return normalized.join(",");
}

export function parseCookieSameSite(
  rawValue: string | undefined,
): CookieSameSite {
  const trimmed = rawValue?.trim().toLowerCase();
  if (!trimmed) {
    return "lax";
  }

  if (!ALLOWED_SAME_SITE_VALUES.has(trimmed as CookieSameSite)) {
    throw new Error(
      `Invalid COOKIE_SAME_SITE value: "${rawValue}". Accepted values are "lax", "strict", or "none".`,
    );
  }

  return trimmed as CookieSameSite;
}

export function parseTrustProxy(
  rawValue: string | undefined,
  nodeEnv: NodeEnvironment,
): TrustProxySetting {
  const trimmed = rawValue?.trim().toLowerCase();
  if (!trimmed) {
    // Render terminates TLS behind a single reverse proxy hop.
    return nodeEnv === "production" ? 1 : false;
  }

  if (trimmed === "false" || trimmed === "0") {
    return false;
  }

  if (trimmed === "true") {
    throw new Error(
      'Invalid TRUST_PROXY value: "true" trusts arbitrary proxies. Use a bounded hop count (e.g., 1 for Render), false, or loopback/linklocal/uniquelocal.',
    );
  }

  if (
    ALLOWED_TRUST_PROXY_KEYWORDS.has(
      trimmed as "loopback" | "linklocal" | "uniquelocal",
    )
  ) {
    return trimmed as "loopback" | "linklocal" | "uniquelocal";
  }

  if (/^\d+$/.test(trimmed)) {
    const hops = Number.parseInt(trimmed, 10);
    if (Number.isInteger(hops) && hops >= 1 && hops <= 5) {
      return hops;
    }
  }

  throw new Error(
    `Invalid TRUST_PROXY value: "${rawValue}". Use an integer between 1 and 5, false, or loopback/linklocal/uniquelocal.`,
  );
}

function parseMongoDbUri(rawUri: string | undefined): string {
  const trimmed = rawUri?.trim();
  if (!trimmed) {
    throw new Error(
      "Missing required environment variable: MONGODB_URI. Add it to your local .env file.",
    );
  }

  if (
    !trimmed.startsWith("mongodb://") &&
    !trimmed.startsWith("mongodb+srv://")
  ) {
    throw new Error(
      "Invalid MONGODB_URI format. Expected a connection string starting with mongodb:// or mongodb+srv://.",
    );
  }

  return trimmed;
}

function parseSecret(rawValue: string | undefined, varName: string): string {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    throw new Error(
      `Missing required environment variable: ${varName}. Add it to your local .env file.`,
    );
  }

  if (trimmed.length < 32) {
    throw new Error(
      `Invalid ${varName}: must be at least 32 characters long.`,
    );
  }

  return trimmed;
}

function parseTokenExpiry(
  rawValue: string | undefined,
  varName: string,
  fallback: string,
): string {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return fallback;
  }

  if (!TOKEN_EXPIRY_PATTERN.test(trimmed)) {
    throw new Error(
      `Invalid ${varName} format. Use values like "15m", "1h", "7d", or seconds.`,
    );
  }

  return trimmed;
}

function parseBcryptSaltRounds(rawValue: string | undefined): number {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return 10;
  }

  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < 8 || parsed > 15) {
    throw new Error(
      "Invalid BCRYPT_SALT_ROUNDS: must be an integer between 8 and 15.",
    );
  }

  return parsed;
}

function parsePositiveEnvInteger(
  rawValue: string | undefined,
  varName: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return fallback;
  }

  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid ${varName}: must be an integer between ${min} and ${max}.`);
  }

  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`Invalid ${varName}: must be an integer between ${min} and ${max}.`);
  }

  return parsed;
}

function parseOptionalCookieSecret(rawValue: string | undefined): string | undefined {
  const trimmed = rawValue?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function parseOptionalString(rawValue: string | undefined): string | undefined {
  const trimmed = rawValue?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function parseOptionalUrl(
  rawValue: string | undefined,
  varName: string,
): string | undefined {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `Invalid ${varName}: expected a valid http:// or https:// URL.`,
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Invalid ${varName}: only http:// and https:// protocols are allowed.`,
    );
  }

  return trimmed;
}

export function parseOptionalCronSecret(
  rawValue: string | undefined,
): string | undefined {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return undefined;
  }

  if (trimmed.length < 32) {
    throw new Error(
      "Invalid CRON_SECRET: must be at least 32 characters long.",
    );
  }

  return trimmed;
}

export function parseUpstashRedisConfig(
  rawUrl: string | undefined,
  rawToken: string | undefined,
  nodeEnv: NodeEnvironment,
): { upstashRedisRestUrl?: string; upstashRedisRestToken?: string } {
  const url = rawUrl?.trim();
  const token = rawToken?.trim();

  if (!url && !token) {
    return {};
  }

  if (!url) {
    throw new Error(
      "Invalid Redis configuration: UPSTASH_REDIS_REST_TOKEN is set without UPSTASH_REDIS_REST_URL.",
    );
  }

  if (!token) {
    throw new Error(
      "Invalid Redis configuration: UPSTASH_REDIS_REST_URL is set without UPSTASH_REDIS_REST_TOKEN.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(
      "Invalid UPSTASH_REDIS_REST_URL: expected a valid HTTPS URL.",
    );
  }

  if (nodeEnv === "production" && parsed.protocol !== "https:") {
    throw new Error(
      "Invalid UPSTASH_REDIS_REST_URL: HTTPS is required in production.",
    );
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(
      "Invalid UPSTASH_REDIS_REST_URL: only https:// (or http:// in non-production) URLs are allowed.",
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error(
      "Invalid UPSTASH_REDIS_REST_URL: embedded credentials are not allowed.",
    );
  }

  return {
    upstashRedisRestUrl: url.replace(/\/+$/, ""),
    upstashRedisRestToken: token,
  };
}

function parseReservationTtlMinutes(rawValue: string | undefined): number {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return 15;
  }

  const parsed = Number.parseInt(trimmed, 10);
  if (!/^\d+$/.test(trimmed) || !Number.isInteger(parsed) || parsed < 1 || parsed > 1440) {
    throw new Error(
      "Invalid RESERVATION_TTL_MINUTES: must be an integer between 1 and 1440.",
    );
  }

  return parsed;
}

loadLocalEnvFile();

const nodeEnv = parseNodeEnv(process.env["NODE_ENV"]);
const jwtAccessSecret = parseSecret(
  process.env["JWT_ACCESS_SECRET"],
  "JWT_ACCESS_SECRET",
);
const jwtRefreshSecret = parseSecret(
  process.env["JWT_REFRESH_SECRET"],
  "JWT_REFRESH_SECRET",
);

if (jwtAccessSecret === jwtRefreshSecret) {
  throw new Error(
    "Invalid JWT configuration: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different values.",
  );
}

const cookieSecret = parseOptionalCookieSecret(process.env["COOKIE_SECRET"]);
const googleClientId = parseOptionalString(process.env["GOOGLE_CLIENT_ID"]);
const googleClientSecret = parseOptionalString(process.env["GOOGLE_CLIENT_SECRET"]);
const googleCallbackUrl = parseOptionalUrl(
  process.env["GOOGLE_CALLBACK_URL"],
  "GOOGLE_CALLBACK_URL",
);
const sslcommerzStoreId = parseOptionalString(process.env["SSLCOMMERZ_STORE_ID"]);
const sslcommerzStorePassword = parseOptionalString(process.env["SSLCOMMERZ_STORE_PASSWORD"]);
const sslcommerzIsLive = process.env["SSLCOMMERZ_IS_LIVE"]?.trim().toLowerCase() === "true";
const sslcommerzBackendUrl = parseOptionalUrl(
  process.env["SSLCOMMERZ_BACKEND_URL"],
  "SSLCOMMERZ_BACKEND_URL",
);
const sslcommerzFrontendUrl = parseOptionalUrl(
  process.env["SSLCOMMERZ_FRONTEND_URL"],
  "SSLCOMMERZ_FRONTEND_URL",
);
const upstashRedisConfig = parseUpstashRedisConfig(
  process.env["UPSTASH_REDIS_REST_URL"],
  process.env["UPSTASH_REDIS_REST_TOKEN"],
  nodeEnv,
);
const cronSecret = parseOptionalCronSecret(process.env["CRON_SECRET"]);
const imgbbApiKey = parseOptionalString(process.env["IMGBB_API_KEY"]);

export const env: AppEnv = {
  port: parsePort(process.env["PORT"]),
  nodeEnv,
  clientUrl: parseClientUrl(process.env["CLIENT_URL"], nodeEnv),
  cookieSameSite: parseCookieSameSite(process.env["COOKIE_SAME_SITE"]),
  trustProxy: parseTrustProxy(process.env["TRUST_PROXY"], nodeEnv),
  ...(googleClientId !== undefined ? { googleClientId } : {}),
  ...(googleClientSecret !== undefined ? { googleClientSecret } : {}),
  ...(googleCallbackUrl !== undefined ? { googleCallbackUrl } : {}),
  ...(sslcommerzStoreId !== undefined ? { sslcommerzStoreId } : {}),
  ...(sslcommerzStorePassword !== undefined ? { sslcommerzStorePassword } : {}),
  sslcommerzIsLive,
  ...(sslcommerzBackendUrl !== undefined ? { sslcommerzBackendUrl } : {}),
  ...(sslcommerzFrontendUrl !== undefined ? { sslcommerzFrontendUrl } : {}),
  mongodbUri: parseMongoDbUri(process.env["MONGODB_URI"]),
  jwtAccessSecret,
  jwtAccessExpiresIn: parseTokenExpiry(
    process.env["JWT_ACCESS_EXPIRES_IN"],
    "JWT_ACCESS_EXPIRES_IN",
    "15m",
  ),
  jwtRefreshSecret,
  jwtRefreshExpiresIn: parseTokenExpiry(
    process.env["JWT_REFRESH_EXPIRES_IN"],
    "JWT_REFRESH_EXPIRES_IN",
    "7d",
  ),
  bcryptSaltRounds: parseBcryptSaltRounds(process.env["BCRYPT_SALT_ROUNDS"]),
  ...(cookieSecret !== undefined ? { cookieSecret } : {}),
  reservationTtlMinutes: parseReservationTtlMinutes(
    process.env["RESERVATION_TTL_MINUTES"],
  ),
  authRateLimitMax: parsePositiveEnvInteger(
    process.env["AUTH_RATE_LIMIT_MAX"],
    "AUTH_RATE_LIMIT_MAX",
    10,
    1,
    10_000,
  ),
  authRateLimitWindowMs: parsePositiveEnvInteger(
    process.env["AUTH_RATE_LIMIT_WINDOW_MS"],
    "AUTH_RATE_LIMIT_WINDOW_MS",
    15 * 60 * 1000,
    1000,
    24 * 60 * 60 * 1000,
  ),
  refreshRateLimitMax: parsePositiveEnvInteger(
    process.env["AUTH_REFRESH_RATE_LIMIT_MAX"],
    "AUTH_REFRESH_RATE_LIMIT_MAX",
    60,
    1,
    100_000,
  ),
  ...(parseOptionalString(process.env["GEMINI_API_KEY"]) !== undefined
    ? { geminiApiKey: parseOptionalString(process.env["GEMINI_API_KEY"]) as string }
    : {}),
  geminiModel: parseOptionalString(process.env["GEMINI_MODEL"]) ?? "gemini-2.5-flash",
  geminiTimeoutMs: parsePositiveEnvInteger(
    process.env["GEMINI_TIMEOUT_MS"],
    "GEMINI_TIMEOUT_MS",
    20_000,
    1_000,
    60_000,
  ),
  geminiMaxOutputTokens: parsePositiveEnvInteger(
    process.env["GEMINI_MAX_OUTPUT_TOKENS"],
    "GEMINI_MAX_OUTPUT_TOKENS",
    2048,
    128,
    8192,
  ),
  aiRateLimitMax: parsePositiveEnvInteger(
    process.env["AI_RATE_LIMIT_MAX"],
    "AI_RATE_LIMIT_MAX",
    20,
    1,
    1_000,
  ),
  aiRateLimitWindowMs: parsePositiveEnvInteger(
    process.env["AI_RATE_LIMIT_WINDOW_MS"],
    "AI_RATE_LIMIT_WINDOW_MS",
    15 * 60 * 1000,
    1_000,
    24 * 60 * 60 * 1000,
  ),
  ...upstashRedisConfig,
  ...(cronSecret !== undefined ? { cronSecret } : {}),
  ...(imgbbApiKey !== undefined ? { imgbbApiKey } : {}),
};
