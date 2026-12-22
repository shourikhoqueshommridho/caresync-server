import type { RequestHandler } from "express";
import {
  getCurrentUser,
  loginUser,
  logoutSession,
  refreshAuthSession,
  registerUser,
} from "../services/authService";
import type { ApiSuccessResponse } from "../types/api";
import type {
  LoginResponseData,
  MeResponseData,
  RefreshResponseData,
  RegisterResponseData,
} from "../types/auth";
import { AppError } from "../utils/appError";
import { validateLoginInput, validateRegisterInput } from "../utils/authValidator";
import {
  REFRESH_COOKIE_NAME,
  getClearRefreshCookieOptions,
  getRefreshCookieOptions,
  parseCookieHeader,
} from "../utils/cookie";

function getRefreshTokenFromRequest(cookieHeader: string | undefined): string | undefined {
  const cookies = parseCookieHeader(cookieHeader);
  return cookies[REFRESH_COOKIE_NAME];
}

export const register: RequestHandler = async (req, res, next) => {
  try {
    const input = validateRegisterInput(req.body);
    const data = await registerUser(input);

    const message =
      data.user.role === "OPERATOR"
        ? "Operator account created and pending admin verification."
        : "Patient account created successfully.";

    const payload: ApiSuccessResponse<RegisterResponseData> = {
      success: true,
      message,
      data,
    };

    res.status(201).json(payload);
  } catch (error) {
    next(error);
  }
};

export const login: RequestHandler = async (req, res, next) => {
  try {
    const input = validateLoginInput(req.body);
    const session = await loginUser(input);
    const maxAgeMs = Math.max(0, session.refreshExpiresAt.getTime() - Date.now());

    res.cookie(
      REFRESH_COOKIE_NAME,
      session.refreshToken,
      getRefreshCookieOptions(maxAgeMs),
    );

    const payload: ApiSuccessResponse<LoginResponseData> = {
      success: true,
      message: "Login successful.",
      data: {
        accessToken: session.accessToken,
        user: session.user,
      },
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const refresh: RequestHandler = async (req, res, next) => {
  try {
    const rawRefreshToken = getRefreshTokenFromRequest(req.headers.cookie);
    const session = await refreshAuthSession(rawRefreshToken);
    const maxAgeMs = Math.max(0, session.refreshExpiresAt.getTime() - Date.now());

    res.cookie(
      REFRESH_COOKIE_NAME,
      session.refreshToken,
      getRefreshCookieOptions(maxAgeMs),
    );

    const payload: ApiSuccessResponse<RefreshResponseData> = {
      success: true,
      message: "Session refreshed successfully.",
      data: {
        accessToken: session.accessToken,
        user: session.user,
      },
    };

    res.status(200).json(payload);
  } catch (error) {
    res.clearCookie(REFRESH_COOKIE_NAME, getClearRefreshCookieOptions());
    next(error);
  }
};

export const logout: RequestHandler = async (req, res, next) => {
  try {
    const rawRefreshToken = getRefreshTokenFromRequest(req.headers.cookie);
    await logoutSession(rawRefreshToken);

    res.clearCookie(REFRESH_COOKIE_NAME, getClearRefreshCookieOptions());

    const payload: ApiSuccessResponse<null> = {
      success: true,
      message: "Logged out successfully.",
      data: null,
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const me: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }

    const user = await getCurrentUser(req.user.id);

    const payload: ApiSuccessResponse<MeResponseData> = {
      success: true,
      message: "Authenticated user retrieved successfully.",
      data: { user },
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
