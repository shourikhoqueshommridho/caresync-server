import crypto from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import { env, type NodeEnvironment } from "../config/env";

interface RateWindow {
  count: number;
  expiresAt: number;
}

export interface RateLimitIncrementResult {
  count: number;
  ttlMs: number;
}

export interface DistributedRateLimitStore {
  /**
   * Atomically increments a fixed-window counter and guarantees the key
   * expires at the end of the window. Returns the updated count and remaining
   * TTL in milliseconds.
   */
  increment(key: string, windowMs: number): Promise<RateLimitIncrementResult>;
}

export interface RateLimiterConfig {
  keyPrefix: string;
  windowMs: number;
  max: number;
  keyFromRequest?: ((req: Request) => string) | undefined;
  message?: string | undefined;
}

export interface RateLimiterDeps {
  /** Injectable clock for deterministic tests; defaults to Date.now. */
  clock?: (() => number) | undefined;
  /** Injectable in-memory store for deterministic local/unit tests. */
  store?: Map<string, RateWindow> | undefined;
  /** Injectable shared/distributed store (e.g., mocked Redis in tests). */
  distributedStore?: DistributedRateLimitStore | undefined;
  /** Optional environment override for tests; defaults to env.nodeEnv. */
  nodeEnv?: NodeEnvironment | undefined;
  /** Optional override for whether default Redis config is considered present. */
  redisConfigured?: boolean | undefined;
}

export interface UpstashRedisStoreOptions {
  url: string;
  token: string;
  timeoutMs?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
}

const PURGE_THRESHOLD = 5_000;
const DEFAULT_REDIS_TIMEOUT_MS = 3_000;
const DEFAULT_RETRY_AFTER_ON_OUTAGE_SECONDS = 30;
const REDIS_KEY_NAMESPACE = "caresync:rl";

/**
 * Single atomic Redis Lua script for fixed-window rate limiting:
 * 1. Increments the key.
 * 2. Sets PEXPIRE on first hit (when count == 1).
 * 3. Self-heals missing TTLs (ttl < 0) so keys can never live forever.
 * 4. Returns {count, pttlMs} atomically in one round trip.
 */
const ATOMIC_INCR_WITH_TTL_SCRIPT = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
`.trim();

export function getClientIp(req: Request): string {
  const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
  return ip.length > 0 ? ip : "unknown";
}

/**
 * Normalizes an email from an untrusted request body into a bounded key
 * fragment. Used in addition to the client IP so credential-stuffing attempts
 * that rotate IPs against one account are still throttled.
 */
export function getEmailKeyFragment(req: Request): string {
  const body: unknown = req.body;
  if (typeof body !== "object" || body === null) {
    return "-";
  }
  const rawEmail = (body as Record<string, unknown>)["email"];
  if (typeof rawEmail !== "string") {
    return "-";
  }
  return rawEmail.trim().toLowerCase().slice(0, 200) || "-";
}

/**
 * Produces a deterministic, privacy-conscious SHA-256 hex digest of a raw
 * limiter key fragment so emails, IPs, and user IDs are never stored verbatim
 * in Redis keys or logs.
 */
export function hashKeyFragment(rawFragment: string): string {
  return crypto.createHash("sha256").update(rawFragment).digest("hex");
}

function buildRedisKey(
  keyPrefix: string,
  windowStart: number,
  rawFragment: string,
): string {
  return `${REDIS_KEY_NAMESPACE}:${keyPrefix}:${windowStart}:${hashKeyFragment(rawFragment)}`;
}

function buildMemoryKey(
  keyPrefix: string,
  windowStart: number,
  rawFragment: string,
): string {
  return `${keyPrefix}:${rawFragment}:${windowStart}`;
}

function purgeExpired(store: Map<string, RateWindow>, now: number): void {
  for (const [key, window] of store) {
    if (window.expiresAt <= now) {
      store.delete(key);
    }
  }
}

const DIGIT_ONLY_PATTERN = /^\d+$/;

function parseStrictSafeInteger(raw: unknown, min: number): number | null {
  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string") {
    if (!DIGIT_ONLY_PATTERN.test(raw)) {
      return null;
    }
    value = Number(raw);
  } else {
    return null;
  }

  if (!Number.isSafeInteger(value) || value < min) {
    return null;
  }

  return value;
}

function parseEvalResult(payload: unknown): RateLimitIncrementResult {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("Redis rate limiter returned a non-object response.");
  }

  const record = payload as Record<string, unknown>;
  if (typeof record["error"] === "string" && record["error"].length > 0) {
    throw new Error("Redis rate limiter command returned an error.");
  }

  const result = record["result"];
  if (!Array.isArray(result) || result.length < 2) {
    throw new Error("Redis rate limiter returned an unexpected EVAL result.");
  }

  const count = parseStrictSafeInteger(result[0], 1);
  const ttlMs = parseStrictSafeInteger(result[1], 0);

  if (count === null || ttlMs === null) {
    throw new Error("Redis rate limiter returned invalid counter values.");
  }

  return { count, ttlMs };
}

/**
 * Serverless-compatible distributed rate-limit store backed by the Upstash
 * Redis REST API. Uses HTTPS fetch with a bounded timeout and an atomic Lua
 * EVAL script—no persistent TCP connections required.
 */
export function createUpstashRedisStore(
  options: UpstashRedisStoreOptions,
): DistributedRateLimitStore {
  const endpoint = options.url.replace(/\/+$/, "");
  const authHeader = `Bearer ${options.token}`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_REDIS_TIMEOUT_MS;
  const fetchFn = options.fetchImpl ?? fetch;

  return {
    async increment(
      key: string,
      windowMs: number,
    ): Promise<RateLimitIncrementResult> {
      const ttlArg = Math.max(1, Math.ceil(windowMs));
      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          Authorization: authHeader,
          "Content-Type": "application/json",
        },
        body: JSON.stringify([
          "EVAL",
          ATOMIC_INCR_WITH_TTL_SCRIPT,
          "1",
          key,
          String(ttlArg),
        ]),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        throw new Error(
          `Redis rate limiter HTTP request failed with status ${response.status}.`,
        );
      }

      const payload: unknown = await response.json();
      return parseEvalResult(payload);
    },
  };
}

let cachedDefaultRedisStore: DistributedRateLimitStore | null = null;

function isDefaultRedisConfigured(): boolean {
  return (
    typeof env.upstashRedisRestUrl === "string" &&
    env.upstashRedisRestUrl.length > 0 &&
    typeof env.upstashRedisRestToken === "string" &&
    env.upstashRedisRestToken.length > 0
  );
}

function getDefaultRedisStore(): DistributedRateLimitStore | null {
  if (!isDefaultRedisConfigured()) {
    return null;
  }

  if (cachedDefaultRedisStore === null) {
    cachedDefaultRedisStore = createUpstashRedisStore({
      url: env.upstashRedisRestUrl as string,
      token: env.upstashRedisRestToken as string,
    });
  }

  return cachedDefaultRedisStore;
}

function sendRateLimitedResponse(
  res: Response,
  retryAfterSeconds: number,
  message?: string,
): void {
  if (res.headersSent || res.writableEnded) {
    return;
  }
  res.setHeader("Retry-After", String(Math.max(1, retryAfterSeconds)));
  res.status(429).json({
    success: false,
    message:
      message ?? "Too many authentication attempts. Please try again later.",
    error: { code: "RATE_LIMITED" },
  });
}

function sendRateLimiterUnavailableResponse(res: Response): void {
  if (res.headersSent || res.writableEnded) {
    return;
  }
  res.setHeader("Retry-After", String(DEFAULT_RETRY_AFTER_ON_OUTAGE_SECONDS));
  res.status(503).json({
    success: false,
    message:
      "Rate limiting service is temporarily unavailable. Please try again shortly.",
    error: { code: "RATE_LIMIT_UNAVAILABLE" },
  });
}

function logRateLimiterError(keyPrefix: string, reason: string): void {
  console.error(
    JSON.stringify({
      scope: "caresync-rate-limiter",
      event: "distributed_rate_limit_error",
      keyPrefix,
      reason,
      timestamp: new Date().toISOString(),
    }),
  );
}

/**
 * Production failure policy (fail-closed):
 * - In `production`, this middleware NEVER falls back to per-instance memory.
 *   If Redis is unconfigured, unreachable, times out, or returns an invalid
 *   response, the request is rejected with HTTP 503 (`RATE_LIMIT_UNAVAILABLE`)
 *   and `Retry-After: 30`.
 * - In `development` and `test`, Redis is used when configured; otherwise a
 *   process-local in-memory `Map` is used synchronously so local workflows and
 *   automated tests run without requiring a Redis account.
 */
export function createRateLimiter(
  config: RateLimiterConfig,
  deps: RateLimiterDeps = {},
): RequestHandler {
  const clock = deps.clock ?? Date.now;
  const nodeEnv = deps.nodeEnv ?? env.nodeEnv;

  const explicitMemoryStore = deps.store;
  const distributedStore =
    explicitMemoryStore !== undefined
      ? null
      : (deps.distributedStore ??
        (deps.redisConfigured === false ? null : getDefaultRedisStore()));

  // Use a local in-memory store ONLY when explicitly injected or outside production.
  const localMemoryStore =
    explicitMemoryStore ??
    (distributedStore === null && nodeEnv !== "production"
      ? new Map<string, RateWindow>()
      : null);

  return (req, res, next) => {
    const now = clock();
    const windowStart = Math.floor(now / config.windowMs) * config.windowMs;
    const rawFragment = config.keyFromRequest
      ? config.keyFromRequest(req)
      : getClientIp(req);

    if (localMemoryStore !== null) {
      const key = buildMemoryKey(config.keyPrefix, windowStart, rawFragment);
      let window = localMemoryStore.get(key);
      if (!window || window.expiresAt <= now) {
        window = { count: 0, expiresAt: windowStart + config.windowMs };
        localMemoryStore.set(key, window);
      }

      window.count += 1;
      if (window.count > config.max) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((window.expiresAt - now) / 1000),
        );
        sendRateLimitedResponse(res, retryAfterSeconds, config.message);
        return;
      }

      if (localMemoryStore.size >= PURGE_THRESHOLD) {
        purgeExpired(localMemoryStore, now);
      }

      next();
      return;
    }

    if (distributedStore === null) {
      logRateLimiterError(config.keyPrefix, "redis_not_configured");
      sendRateLimiterUnavailableResponse(res);
      return;
    }

    const redisKey = buildRedisKey(config.keyPrefix, windowStart, rawFragment);
    const remainingWindowMs = Math.max(
      1,
      windowStart + config.windowMs - now,
    );

    return distributedStore
      .increment(redisKey, remainingWindowMs)
      .then((result) => {
        if (result.count > config.max) {
          const retryAfterSeconds = Math.max(
            1,
            Math.ceil(result.ttlMs / 1000),
          );
          sendRateLimitedResponse(res, retryAfterSeconds, config.message);
          return;
        }
        next();
      })
      .catch((error: unknown) => {
        const reason =
          error instanceof Error ? error.name : "UnknownRedisError";
        logRateLimiterError(config.keyPrefix, reason);
        sendRateLimiterUnavailableResponse(res);
      });
  };
}
