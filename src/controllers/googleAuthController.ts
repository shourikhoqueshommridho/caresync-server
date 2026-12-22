import type { RequestHandler } from "express";
import { Department } from "../models/Department";
import { issueAuthSession } from "../services/authService";
import { resolveOrCreateGoogleUser } from "../services/googleAuthService";
import { AppError } from "../utils/appError";
import {
  REFRESH_COOKIE_NAME,
  getRefreshCookieOptions,
  parseCookieHeader,
} from "../utils/cookie";
import {
  GOOGLE_OAUTH_STATE_COOKIE,
  buildFrontendErrorRedirectUrl,
  buildFrontendSuccessRedirectUrl,
  buildGoogleAuthorizationUrl,
  createPkceChallenge,
  createPkceVerifier,
  createSignedOAuthState,
  exchangeCodeForGoogleIdentity,
  getClearGoogleStateCookieOptions,
  getGoogleOAuthConfig,
  getGoogleStateCookieOptions,
  isValidObjectIdString,
  normalizeGoogleMode,
  normalizeGoogleRole,
  verifySignedOAuthState,
  type GoogleOAuthMode,
  type GoogleRedirectErrorCode,
} from "../utils/googleOAuth";

function mapErrorToRedirectCode(error: unknown): GoogleRedirectErrorCode {
  if (error instanceof AppError) {
    switch (error.code) {
      case "GOOGLE_OAUTH_NOT_CONFIGURED":
        return "not_configured";
      case "INVALID_OAUTH_STATE":
        return "invalid_state";
      case "GOOGLE_EMAIL_UNVERIFIED":
        return "unverified_email";
      case "ACCOUNT_INACTIVE":
        return "account_inactive";
      case "GOOGLE_ACCOUNT_CONFLICT":
        return "account_conflict";
      case "INVALID_DEPARTMENT":
        return "invalid_department";
      default:
        return "oauth_failed";
    }
  }
  return "oauth_failed";
}

export const startGoogleAuth: RequestHandler = async (req, res) => {
  const mode = normalizeGoogleMode(req.query["mode"]);
  const role = normalizeGoogleRole(req.query["role"]);

  try {
    let departmentId: string | undefined;
    if (mode === "register" && role === "OPERATOR") {
      const rawDepartmentId = req.query["departmentId"];
      const trimmedDepartmentId =
        typeof rawDepartmentId === "string" ? rawDepartmentId.trim() : "";

      if (!trimmedDepartmentId || !isValidObjectIdString(trimmedDepartmentId)) {
        res.redirect(
          302,
          buildFrontendErrorRedirectUrl({
            mode,
            errorCode: "invalid_department",
          }),
        );
        return;
      }

      const activeDepartment = await Department.findOne({
        _id: trimmedDepartmentId,
        isActive: true,
      })
        .select("_id")
        .lean();

      if (!activeDepartment) {
        res.redirect(
          302,
          buildFrontendErrorRedirectUrl({
            mode,
            errorCode: "invalid_department",
          }),
        );
        return;
      }

      departmentId = String(activeDepartment._id);
    }

    const config = getGoogleOAuthConfig();
    const codeVerifier = createPkceVerifier();
    const codeChallenge = createPkceChallenge(codeVerifier);
    const { token, nonce } = createSignedOAuthState({
      mode,
      role,
      ...(departmentId !== undefined ? { departmentId } : {}),
      codeVerifier,
    });

    res.cookie(GOOGLE_OAUTH_STATE_COOKIE, token, getGoogleStateCookieOptions());

    const authorizationUrl = buildGoogleAuthorizationUrl({
      config,
      stateNonce: nonce,
      codeChallenge,
    });

    res.redirect(302, authorizationUrl);
  } catch (error) {
    const errorCode = mapErrorToRedirectCode(error);
    res.redirect(302, buildFrontendErrorRedirectUrl({ mode, errorCode }));
  }
};

export const handleGoogleCallback: RequestHandler = async (req, res) => {
  const cookies = parseCookieHeader(req.headers.cookie);
  const stateCookie = cookies[GOOGLE_OAUTH_STATE_COOKIE];

  // Always clear the short-lived state cookie on callback.
  res.clearCookie(GOOGLE_OAUTH_STATE_COOKIE, getClearGoogleStateCookieOptions());

  let mode: GoogleOAuthMode = "login";
  const rawError = req.query["error"];
  const rawState = req.query["state"];
  const rawCode = req.query["code"];

  if (typeof rawError === "string" && rawError.length > 0) {
    const errorCode: GoogleRedirectErrorCode =
      rawError === "access_denied" ? "consent_cancelled" : "oauth_failed";
    res.redirect(302, buildFrontendErrorRedirectUrl({ mode, errorCode }));
    return;
  }

  try {
    const verifiedState = verifySignedOAuthState(
      stateCookie,
      typeof rawState === "string" ? rawState : undefined,
    );
    mode = verifiedState.mode;

    if (typeof rawCode !== "string" || rawCode.trim().length === 0) {
      res.redirect(
        302,
        buildFrontendErrorRedirectUrl({ mode, errorCode: "invalid_callback" }),
      );
      return;
    }

    const config = getGoogleOAuthConfig();
    const identity = await exchangeCodeForGoogleIdentity({
      code: rawCode.trim(),
      codeVerifier: verifiedState.codeVerifier,
      config,
    });

    const { user } = await resolveOrCreateGoogleUser(
      identity,
      verifiedState.role,
      undefined,
      verifiedState.departmentId
        ? { departmentId: verifiedState.departmentId }
        : {},
    );

    const { session } = await issueAuthSession(user);
    const maxAgeMs = Math.max(0, session.refreshExpiresAt.getTime() - Date.now());

    res.cookie(
      REFRESH_COOKIE_NAME,
      session.refreshToken,
      getRefreshCookieOptions(maxAgeMs),
    );

    res.redirect(302, buildFrontendSuccessRedirectUrl());
  } catch (error) {
    const errorCode = mapErrorToRedirectCode(error);
    console.warn(`[CareSync][GoogleOAuth] Callback failed with code=${errorCode}`);
    res.redirect(302, buildFrontendErrorRedirectUrl({ mode, errorCode }));
  }
};
