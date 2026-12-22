import type { Request, RequestHandler } from "express";

interface RateWindow {
  count: number;
  expiresAt: number;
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
  /** Injectable store for deterministic tests; defaults to a private Map. */
  store?: Map<string, RateWindow> | undefined;
}

const PURGE_THRESHOLD = 5_000;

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

function purgeExpired(store: Map<string, RateWindow>, now: number): void {
  for (const [key, window] of store) {
    if (window.expiresAt <= now) {
      store.delete(key);
    }
  }
}

/**
 * Small fixed-window in-memory limiter. It is mounted only on sensitive auth
 * routes, so normal authenticated API traffic is never counted.
 *
 * Limitation: state is per process. With multiple backend instances behind a
 * load balancer the effective limit is max * instanceCount; a shared store
 * (Redis/MongoDB with TTL) is required for a global limit. See Remaining Risks.
 */
export function createRateLimiter(
  config: RateLimiterConfig,
  deps: RateLimiterDeps = {},
): RequestHandler {
  const clock = deps.clock ?? Date.now;
  const store = deps.store ?? new Map<string, RateWindow>();

  return (req, res, next) => {
    const now = clock();
    const windowStart = Math.floor(now / config.windowMs) * config.windowMs;
    const key = `${config.keyPrefix}:${
      config.keyFromRequest ? config.keyFromRequest(req) : getClientIp(req)
    }:${windowStart}`;

    let window = store.get(key);
    if (!window || window.expiresAt <= now) {
      window = { count: 0, expiresAt: windowStart + config.windowMs };
      store.set(key, window);
    }

    window.count += 1;
    if (window.count > config.max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((window.expiresAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({
        success: false,
        message:
          config.message ?? "Too many authentication attempts. Please try again later.",
        error: { code: "RATE_LIMITED" },
      });
      return;
    }

    if (store.size >= PURGE_THRESHOLD) {
      purgeExpired(store, now);
    }

    next();
  };
}
