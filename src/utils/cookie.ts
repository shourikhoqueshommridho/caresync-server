import crypto from "node:crypto";
import type { CookieOptions } from "express";
import { env, type CookieSameSite, type NodeEnvironment } from "../config/env";

export const REFRESH_COOKIE_NAME = "caresync_refresh_token";

const EXPIRY_UNITS_MS: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
  y: 365 * 24 * 60 * 60 * 1000,
};

export function parseExpiryToMs(expiresIn: string): number {
  const match = /^(\d+)(ms|s|m|h|d|w|y)?$/.exec(expiresIn.trim());
  if (!match) {
    return 7 * 24 * 60 * 60 * 1000;
  }

  const amount = Number.parseInt(match[1] ?? "7", 10);
  const unit = match[2] ?? "s";
  const multiplier = EXPIRY_UNITS_MS[unit] ?? 1000;

  return amount * multiplier;
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function hashesMatch(leftHex: string, rightHex: string): boolean {
  const left = Buffer.from(leftHex, "hex");
  const right = Buffer.from(rightHex, "hex");

  if (left.length !== right.length || left.length === 0) {
    return false;
  }

  return crypto.timingSafeEqual(left, right);
}

export function parseCookieHeader(
  cookieHeader: string | undefined,
): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) {
    return cookies;
  }

  for (const part of cookieHeader.split(";")) {
    const separatorIndex = part.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const name = part.slice(0, separatorIndex).trim();
    if (!name) {
      continue;
    }

    const rawValue = part.slice(separatorIndex + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }

  return cookies;
}

/**
 * Builds refresh cookie attributes consistently for both setting and clearing.
 *
 * Security invariants:
 * - `httpOnly` is always true so scripts cannot read the refresh token.
 * - `secure` is always true in production and whenever `sameSite === "none"`
 *   (browsers reject `SameSite=None` without `Secure`).
 *
 * Third-party cookie note:
 * Setting `COOKIE_SAME_SITE=none` enables cross-origin refresh cookies between
 * separate Vercel (`*.vercel.app`) and Render (`*.onrender.com`) origins, but
 * some browsers/modes (Safari ITP, Brave Shields, Firefox ETP, Chrome incognito)
 * may still block third-party cookies. For maximum compatibility across all
 * browsers, serve frontend and API under the same site (custom domain + API
 * subdomain) or via a same-origin reverse proxy rewrite.
 */
export function buildRefreshCookieOptions(options: {
  nodeEnv: NodeEnvironment;
  sameSite: CookieSameSite;
  maxAgeMs?: number;
}): CookieOptions {
  const secure = options.nodeEnv === "production" || options.sameSite === "none";

  return {
    httpOnly: true,
    secure,
    sameSite: options.sameSite,
    path: "/api/auth",
    ...(options.maxAgeMs !== undefined ? { maxAge: options.maxAgeMs } : {}),
  };
}

export function getRefreshCookieOptions(maxAgeMs: number): CookieOptions {
  return buildRefreshCookieOptions({
    nodeEnv: env.nodeEnv,
    sameSite: env.cookieSameSite,
    maxAgeMs,
  });
}

export function getClearRefreshCookieOptions(): CookieOptions {
  return buildRefreshCookieOptions({
    nodeEnv: env.nodeEnv,
    sameSite: env.cookieSameSite,
  });
}
