import crypto from "node:crypto";
import type { CookieOptions } from "express";
import { env } from "../config/env";
import { parseAllowedOrigins } from "../middlewares/cors";
import type { PublicRegistrationRole } from "../types/auth";
import { AppError } from "./appError";

export const GOOGLE_OAUTH_STATE_COOKIE = "caresync_google_oauth_state";
const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_ISSUERS = new Set([
  "https://accounts.google.com",
  "accounts.google.com",
]);
const STATE_TTL_MS = 10 * 60 * 1000;
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

export function isValidObjectIdString(value: string): boolean {
  return OBJECT_ID_PATTERN.test(value);
}

export type GoogleOAuthMode = "login" | "register";

export interface GoogleOAuthStatePayload {
  nonce: string;
  mode: GoogleOAuthMode;
  role: PublicRegistrationRole;
  departmentId?: string;
  codeVerifier: string;
  exp: number;
}

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture?: string;
}

export type GoogleRedirectErrorCode =
  | "not_configured"
  | "consent_cancelled"
  | "invalid_state"
  | "invalid_callback"
  | "unverified_email"
  | "account_inactive"
  | "account_conflict"
  | "invalid_department"
  | "oauth_failed";

export function getGoogleOAuthConfig(): GoogleOAuthConfig {
  if (!env.googleClientId || !env.googleClientSecret || !env.googleCallbackUrl) {
    throw new AppError(
      "Google authentication is not configured on the server.",
      503,
      "GOOGLE_OAUTH_NOT_CONFIGURED",
    );
  }

  return {
    clientId: env.googleClientId,
    clientSecret: env.googleClientSecret,
    callbackUrl: env.googleCallbackUrl,
  };
}

function getStateSigningKey(): Buffer {
  return crypto
    .createHmac("sha256", env.jwtRefreshSecret)
    .update("caresync:google-oauth-state")
    .digest();
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

function signStateBody(body: string): string {
  return crypto
    .createHmac("sha256", getStateSigningKey())
    .update(body)
    .digest("base64url");
}

export function createPkceVerifier(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function createPkceChallenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

export function normalizeGoogleMode(rawMode: unknown): GoogleOAuthMode {
  return rawMode === "register" ? "register" : "login";
}

/**
 * Only PATIENT and OPERATOR are ever allowed in Google signup state.
 * Any other value (including ADMIN) safely falls back to PATIENT.
 */
export function normalizeGoogleRole(rawRole: unknown): PublicRegistrationRole {
  return rawRole === "OPERATOR" ? "OPERATOR" : "PATIENT";
}

export function createSignedOAuthState(options: {
  mode: GoogleOAuthMode;
  role: PublicRegistrationRole;
  departmentId?: string;
  codeVerifier: string;
  nowMs?: number;
}): { token: string; nonce: string } {
  const nonce = crypto.randomBytes(16).toString("base64url");
  const trimmedDeptId = options.departmentId?.trim();
  const includeDepartmentId =
    options.mode === "register" &&
    options.role === "OPERATOR" &&
    typeof trimmedDeptId === "string" &&
    isValidObjectIdString(trimmedDeptId);

  const payload: GoogleOAuthStatePayload = {
    nonce,
    mode: options.mode,
    role: options.role,
    ...(includeDepartmentId ? { departmentId: trimmedDeptId } : {}),
    codeVerifier: options.codeVerifier,
    exp: (options.nowMs ?? Date.now()) + STATE_TTL_MS,
  };

  const encoded = base64UrlEncode(JSON.stringify(payload));
  const signature = signStateBody(encoded);
  return { token: `${encoded}.${signature}`, nonce };
}

export function verifySignedOAuthState(
  stateToken: string | undefined,
  queryState: string | undefined,
  nowMs: number = Date.now(),
): GoogleOAuthStatePayload {
  if (!stateToken || !queryState) {
    throw new AppError("Invalid OAuth state parameter.", 400, "INVALID_OAUTH_STATE");
  }

  const tokenParts = stateToken.split(".");
  if (tokenParts.length !== 2) {
    throw new AppError("Invalid OAuth state format.", 400, "INVALID_OAUTH_STATE");
  }

  const [encoded, providedSig] = tokenParts;
  if (!encoded || !providedSig) {
    throw new AppError("Invalid OAuth state format.", 400, "INVALID_OAUTH_STATE");
  }

  const expectedSig = signStateBody(encoded);
  const left = Buffer.from(providedSig, "utf8");
  const right = Buffer.from(expectedSig, "utf8");
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
    throw new AppError("OAuth state signature mismatch.", 400, "INVALID_OAUTH_STATE");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(base64UrlDecode(encoded));
  } catch {
    throw new AppError("Invalid OAuth state payload.", 400, "INVALID_OAUTH_STATE");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new AppError("Invalid OAuth state payload.", 400, "INVALID_OAUTH_STATE");
  }

  const record = parsed as Record<string, unknown>;
  const nonce = record["nonce"];
  const mode = record["mode"];
  const role = record["role"];
  const departmentId = record["departmentId"];
  const codeVerifier = record["codeVerifier"];
  const exp = record["exp"];

  if (
    typeof nonce !== "string" ||
    nonce.length === 0 ||
    (mode !== "login" && mode !== "register") ||
    (role !== "PATIENT" && role !== "OPERATOR") ||
    (departmentId !== undefined &&
      (typeof departmentId !== "string" || !isValidObjectIdString(departmentId))) ||
    typeof codeVerifier !== "string" ||
    codeVerifier.length < 20 ||
    typeof exp !== "number"
  ) {
    throw new AppError("Invalid OAuth state payload.", 400, "INVALID_OAUTH_STATE");
  }

  const nonceLeft = Buffer.from(nonce, "utf8");
  const nonceRight = Buffer.from(queryState, "utf8");
  if (nonceLeft.length !== nonceRight.length || !crypto.timingSafeEqual(nonceLeft, nonceRight)) {
    throw new AppError("OAuth state mismatch.", 400, "INVALID_OAUTH_STATE");
  }

  if (exp <= nowMs) {
    throw new AppError("OAuth session expired. Please try again.", 400, "INVALID_OAUTH_STATE");
  }

  return {
    nonce,
    mode,
    role,
    ...(mode === "register" && role === "OPERATOR" && typeof departmentId === "string"
      ? { departmentId }
      : {}),
    codeVerifier,
    exp,
  };
}

export function getGoogleStateCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.nodeEnv === "production" || env.cookieSameSite === "none",
    sameSite: "lax",
    path: "/api/auth/google",
    maxAge: STATE_TTL_MS,
  };
}

export function getClearGoogleStateCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.nodeEnv === "production" || env.cookieSameSite === "none",
    sameSite: "lax",
    path: "/api/auth/google",
  };
}

export function buildGoogleAuthorizationUrl(options: {
  config: GoogleOAuthConfig;
  stateNonce: string;
  codeChallenge: string;
}): string {
  const params = new URLSearchParams({
    client_id: options.config.clientId,
    redirect_uri: options.config.callbackUrl,
    response_type: "code",
    scope: "openid email profile",
    state: options.stateNonce,
    code_challenge: options.codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });

  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export function parseAndValidateGoogleIdToken(
  idToken: string,
  expectedClientId: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): GoogleIdentity {
  const parts = idToken.split(".");
  if (parts.length !== 3 || !parts[1]) {
    throw new AppError("Invalid Google ID token.", 401, "GOOGLE_IDENTITY_INVALID");
  }

  let claims: unknown;
  try {
    claims = JSON.parse(base64UrlDecode(parts[1]));
  } catch {
    throw new AppError("Invalid Google ID token payload.", 401, "GOOGLE_IDENTITY_INVALID");
  }

  if (typeof claims !== "object" || claims === null) {
    throw new AppError("Invalid Google ID token claims.", 401, "GOOGLE_IDENTITY_INVALID");
  }

  const c = claims as Record<string, unknown>;
  const iss = c["iss"];
  const aud = c["aud"];
  const exp = c["exp"];
  const sub = c["sub"];
  const email = c["email"];
  const emailVerified = c["email_verified"];
  const name = c["name"];
  const picture = c["picture"];

  if (typeof iss !== "string" || !GOOGLE_ISSUERS.has(iss)) {
    throw new AppError("Invalid Google token issuer.", 401, "GOOGLE_IDENTITY_INVALID");
  }

  if (aud !== expectedClientId) {
    throw new AppError("Invalid Google token audience.", 401, "GOOGLE_IDENTITY_INVALID");
  }

  if (typeof exp !== "number" || exp <= nowSeconds) {
    throw new AppError("Google ID token has expired.", 401, "GOOGLE_IDENTITY_INVALID");
  }

  if (typeof sub !== "string" || sub.trim().length === 0) {
    throw new AppError("Google identity subject is missing.", 401, "GOOGLE_IDENTITY_INVALID");
  }

  if (typeof email !== "string" || email.trim().length === 0) {
    throw new AppError("Google account email is missing.", 401, "GOOGLE_IDENTITY_INVALID");
  }

  if (emailVerified !== true) {
    throw new AppError(
      "Your Google email address must be verified before signing in.",
      403,
      "GOOGLE_EMAIL_UNVERIFIED",
    );
  }

  const resolvedName =
    typeof name === "string" && name.trim().length >= 2
      ? name.trim().slice(0, 100)
      : (email.split("@")[0] ?? "CareSync User").slice(0, 100);

  return {
    sub: sub.trim(),
    email: email.trim().toLowerCase(),
    emailVerified: true,
    name: resolvedName,
    ...(typeof picture === "string" && picture.trim().length > 0
      ? { picture: picture.trim() }
      : {}),
  };
}

/**
 * Exchanges the authorization code directly with Google's TLS token endpoint
 * using client_secret + PKCE code_verifier (OIDC Core §3.1.3.7).
 */
export async function exchangeCodeForGoogleIdentity(options: {
  code: string;
  codeVerifier: string;
  config: GoogleOAuthConfig;
}): Promise<GoogleIdentity> {
  const body = new URLSearchParams({
    code: options.code,
    client_id: options.config.clientId,
    client_secret: options.config.clientSecret,
    redirect_uri: options.config.callbackUrl,
    grant_type: "authorization_code",
    code_verifier: options.codeVerifier,
  });

  const response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });

  if (!response.ok) {
    throw new AppError(
      "Unable to verify authorization code with Google.",
      401,
      "GOOGLE_TOKEN_EXCHANGE_FAILED",
    );
  }

  const data = (await response.json()) as { id_token?: unknown };
  if (typeof data.id_token !== "string" || data.id_token.length === 0) {
    throw new AppError(
      "Google did not return a valid identity token.",
      401,
      "GOOGLE_IDENTITY_INVALID",
    );
  }

  return parseAndValidateGoogleIdToken(data.id_token, options.config.clientId);
}

/**
 * Returns only the first configured exact origin from CLIENT_URL.
 * Never accepts user-supplied redirect URLs.
 */
export function getSafeFrontendOrigin(rawClientUrl: string = env.clientUrl): string {
  const origins = parseAllowedOrigins(rawClientUrl);
  return origins[0] ?? "http://localhost:3000";
}

export function buildFrontendSuccessRedirectUrl(
  rawClientUrl: string = env.clientUrl,
): string {
  const origin = getSafeFrontendOrigin(rawClientUrl);
  return `${origin}/auth/callback?provider=google`;
}

export function buildFrontendErrorRedirectUrl(options: {
  mode: GoogleOAuthMode;
  errorCode: GoogleRedirectErrorCode;
  rawClientUrl?: string;
}): string {
  const origin = getSafeFrontendOrigin(options.rawClientUrl);
  const path = options.mode === "register" ? "/register" : "/login";
  return `${origin}${path}?googleError=${encodeURIComponent(options.errorCode)}`;
}
