import jwt, { type JwtPayload, type SignOptions } from "jsonwebtoken";
import { env } from "../config/env";
import {
  USER_ROLES,
  type AuthTokenPayload,
  type AuthenticatedUser,
  type RefreshTokenPayload,
  type UserRole,
} from "../types/auth";
import { AppError } from "./appError";

function parseTokenRole(value: unknown): UserRole | null {
  if (typeof value !== "string") {
    return null;
  }
  if (value === "USER") {
    return "PATIENT";
  }
  if ((USER_ROLES as readonly string[]).includes(value)) {
    return value as UserRole;
  }
  return null;
}

export function generateAccessToken(user: AuthenticatedUser): string {
  const payload: Omit<AuthTokenPayload, "iat" | "exp"> = {
    sub: user.id,
    email: user.email,
    role: user.role,
  };

  const options: SignOptions = {
    expiresIn: env.jwtAccessExpiresIn as NonNullable<SignOptions["expiresIn"]>,
  };

  return jwt.sign(payload, env.jwtAccessSecret, options);
}

export function verifyAccessToken(token: string): AuthTokenPayload {
  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret);

    if (typeof decoded === "string" || decoded === null) {
      throw new AppError("Invalid authentication token.", 401, "INVALID_TOKEN");
    }

    const payload = decoded as JwtPayload;
    const sub = payload["sub"];
    const email = payload["email"];
    const role = parseTokenRole(payload["role"]);

    if (typeof sub !== "string" || typeof email !== "string" || role === null) {
      throw new AppError("Invalid authentication token.", 401, "INVALID_TOKEN");
    }

    const verified: AuthTokenPayload = {
      sub,
      email,
      role,
    };

    if (typeof payload.iat === "number") {
      verified.iat = payload.iat;
    }
    if (typeof payload.exp === "number") {
      verified.exp = payload.exp;
    }

    return verified;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (error instanceof jwt.TokenExpiredError) {
      throw new AppError("Authentication token has expired.", 401, "TOKEN_EXPIRED");
    }
    throw new AppError("Invalid authentication token.", 401, "INVALID_TOKEN");
  }
}

export function generateRefreshToken(
  user: AuthenticatedUser,
  tokenId: string,
  familyId: string,
): string {
  const payload: Omit<RefreshTokenPayload, "iat" | "exp"> = {
    sub: user.id,
    email: user.email,
    role: user.role,
    jti: tokenId,
    familyId,
  };

  const options: SignOptions = {
    expiresIn: env.jwtRefreshExpiresIn as NonNullable<SignOptions["expiresIn"]>,
  };

  return jwt.sign(payload, env.jwtRefreshSecret, options);
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  try {
    const decoded = jwt.verify(token, env.jwtRefreshSecret);

    if (typeof decoded === "string" || decoded === null) {
      throw new AppError("Invalid refresh token.", 401, "INVALID_REFRESH_TOKEN");
    }

    const payload = decoded as JwtPayload;
    const sub = payload["sub"];
    const email = payload["email"];
    const role = parseTokenRole(payload["role"]);
    const jti = payload["jti"];
    const familyId = payload["familyId"];

    if (
      typeof sub !== "string" ||
      typeof email !== "string" ||
      role === null ||
      typeof jti !== "string" ||
      typeof familyId !== "string"
    ) {
      throw new AppError("Invalid refresh token.", 401, "INVALID_REFRESH_TOKEN");
    }

    const verified: RefreshTokenPayload = {
      sub,
      email,
      role,
      jti,
      familyId,
    };

    if (typeof payload.iat === "number") {
      verified.iat = payload.iat;
    }
    if (typeof payload.exp === "number") {
      verified.exp = payload.exp;
    }

    return verified;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (error instanceof jwt.TokenExpiredError) {
      throw new AppError("Refresh token has expired.", 401, "REFRESH_TOKEN_EXPIRED");
    }
    throw new AppError("Invalid refresh token.", 401, "INVALID_REFRESH_TOKEN");
  }
}
