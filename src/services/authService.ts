import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { Types } from "mongoose";
import { env } from "../config/env";
import { Department } from "../models/Department";
import { RefreshSession } from "../models/RefreshSession";
import { User, toSafeUser, type IUser, type UserDocument } from "../models/User";
import type {
  AuthSessionResult,
  LoginInput,
  RegisterInput,
  RegisterResponseData,
  SafeUser,
} from "../types/auth";
import type { DoctorDepartmentRef } from "../types/doctor";
import { AppError } from "../utils/appError";
import { hashToken, hashesMatch, parseExpiryToMs } from "../utils/cookie";
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
} from "../utils/jwt";

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

export async function attachDepartmentsToSafeUsers(
  users: UserDocument[],
): Promise<SafeUser[]> {
  const safeUsers = users.map(toSafeUser);
  const deptIds = users
    .map((user) => user.departmentId)
    .filter((id): id is Types.ObjectId => id !== undefined);
  const uniqueIds = [...new Set(deptIds.map((id) => id.toString()))];

  if (uniqueIds.length === 0) {
    return safeUsers;
  }

  const departments = await Department.find({
    _id: { $in: uniqueIds.map((id) => new Types.ObjectId(id)) },
  }).select("name slug");

  const deptById = new Map<string, DoctorDepartmentRef>(
    departments.map((dept) => [
      (dept._id as Types.ObjectId).toString(),
      {
        id: (dept._id as Types.ObjectId).toString(),
        name: dept.name,
        slug: dept.slug,
      },
    ]),
  );

  for (let i = 0; i < users.length; i++) {
    const deptId = users[i]?.departmentId?.toString();
    const safeUser = safeUsers[i];
    if (deptId && safeUser) {
      const ref = deptById.get(deptId);
      if (ref) {
        safeUser.department = ref;
      }
    }
  }

  return safeUsers;
}

export async function issueAuthSession(
  user: UserDocument,
  familyId?: string,
): Promise<{ session: AuthSessionResult; tokenId: string }> {
  const [safeUser] = await attachDepartmentsToSafeUsers([user]);
  if (!safeUser) {
    throw new AppError("Failed to serialize user account.", 500, "INTERNAL_ERROR");
  }
  const resolvedFamilyId = familyId ?? crypto.randomUUID();
  const tokenId = crypto.randomUUID();
  const refreshTtlMs = parseExpiryToMs(env.jwtRefreshExpiresIn);
  const refreshExpiresAt = new Date(Date.now() + refreshTtlMs);

  const authUser = {
    id: safeUser.id,
    email: safeUser.email,
    role: safeUser.role,
  };

  const accessToken = generateAccessToken(authUser);
  const refreshToken = generateRefreshToken(authUser, tokenId, resolvedFamilyId);
  const tokenHash = hashToken(refreshToken);

  await RefreshSession.create({
    userId: user._id as Types.ObjectId,
    tokenId,
    familyId: resolvedFamilyId,
    tokenHash,
    expiresAt: refreshExpiresAt,
  });

  return {
    session: {
      accessToken,
      refreshToken,
      refreshExpiresAt,
      user: safeUser,
    },
    tokenId,
  };
}

export async function registerUser(
  input: RegisterInput,
): Promise<RegisterResponseData> {
  const existingUser = await User.exists({ email: input.email });
  if (existingUser) {
    throw new AppError(
      "An account with this email already exists.",
      409,
      "EMAIL_ALREADY_EXISTS",
    );
  }

  let validatedDepartment: DoctorDepartmentRef | undefined;
  if (input.role === "OPERATOR") {
    if (!input.departmentId || !Types.ObjectId.isValid(input.departmentId)) {
      throw new AppError(
        "Medical department is required for operator registration.",
        400,
        "VALIDATION_ERROR",
      );
    }

    const department = await Department.findOne({
      _id: new Types.ObjectId(input.departmentId),
      isActive: true,
    }).select("name slug");

    if (!department) {
      throw new AppError(
        "Selected medical department does not exist or is inactive.",
        400,
        "INVALID_DEPARTMENT",
      );
    }

    validatedDepartment = {
      id: (department._id as Types.ObjectId).toString(),
      name: department.name,
      slug: department.slug,
    };
  }

  const hashedPassword = await bcrypt.hash(input.password, env.bcryptSaltRounds);

  const newUserData: Omit<IUser, "createdAt" | "updatedAt"> = {
    name: input.name,
    email: input.email,
    password: hashedPassword,
    authProvider: "LOCAL",
    role: input.role,
    isActive: true,
  };

  if (input.profileImage !== undefined) {
    newUserData.profileImage = input.profileImage;
  }

  if (input.role === "OPERATOR") {
    newUserData.operatorApprovalStatus = "PENDING";
    if (validatedDepartment) {
      newUserData.departmentId = new Types.ObjectId(validatedDepartment.id);
    }
  }

  try {
    const user = await User.create(newUserData);
    const safeUser = toSafeUser(user);
    if (validatedDepartment) {
      safeUser.department = validatedDepartment;
    }
    return { user: safeUser };
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(
        "An account with this email already exists.",
        409,
        "EMAIL_ALREADY_EXISTS",
      );
    }
    throw error;
  }
}

export async function loginUser(input: LoginInput): Promise<AuthSessionResult> {
  const user = await User.findOne({ email: input.email }).select("+password");

  if (!user) {
    throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
  }

  if (!user.password) {
    throw new AppError(
      "This account uses Google Sign-In. Please continue with Google.",
      401,
      "GOOGLE_AUTH_ONLY",
    );
  }

  const passwordMatches = await bcrypt.compare(input.password, user.password);
  if (!passwordMatches) {
    throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
  }

  if (!user.isActive) {
    throw new AppError(
      "Your account is inactive. Please contact support.",
      403,
      "ACCOUNT_INACTIVE",
    );
  }

  const { session } = await issueAuthSession(user);
  return session;
}

export async function refreshAuthSession(
  rawRefreshToken: string | undefined,
): Promise<AuthSessionResult> {
  if (!rawRefreshToken) {
    throw new AppError("Refresh token is missing.", 401, "MISSING_REFRESH_TOKEN");
  }

  const payload = verifyRefreshToken(rawRefreshToken);
  const storedSession = await RefreshSession.findOne({ tokenId: payload.jti });

  if (!storedSession) {
    throw new AppError("Refresh session not found.", 401, "INVALID_REFRESH_TOKEN");
  }

  const incomingHash = hashToken(rawRefreshToken);
  if (!hashesMatch(storedSession.tokenHash, incomingHash)) {
    throw new AppError("Invalid refresh token.", 401, "INVALID_REFRESH_TOKEN");
  }

  // Reuse detection: if an already-revoked token is replayed, revoke the
  // entire session family so compromised tokens cannot continue rotating.
  if (storedSession.revokedAt) {
    await RefreshSession.updateMany(
      { familyId: storedSession.familyId, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    );
    throw new AppError(
      "Refresh token has already been used or revoked. Please log in again.",
      401,
      "REFRESH_TOKEN_REUSED",
    );
  }

  if (storedSession.expiresAt.getTime() <= Date.now()) {
    storedSession.revokedAt = new Date();
    await storedSession.save();
    throw new AppError("Refresh token has expired.", 401, "REFRESH_TOKEN_EXPIRED");
  }

  const user = await User.findById(storedSession.userId);
  if (!user) {
    storedSession.revokedAt = new Date();
    await storedSession.save();
    throw new AppError("User account not found.", 401, "INVALID_REFRESH_TOKEN");
  }

  if (!user.isActive) {
    await RefreshSession.updateMany(
      { familyId: storedSession.familyId, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    );
    throw new AppError(
      "Your account is inactive. Please contact support.",
      403,
      "ACCOUNT_INACTIVE",
    );
  }

  const { session, tokenId: nextTokenId } = await issueAuthSession(
    user,
    storedSession.familyId,
  );

  storedSession.revokedAt = new Date();
  storedSession.replacedByTokenId = nextTokenId;
  await storedSession.save();

  return session;
}

export async function logoutSession(
  rawRefreshToken: string | undefined,
): Promise<void> {
  if (!rawRefreshToken) {
    return;
  }

  const tokenHash = hashToken(rawRefreshToken);

  try {
    const payload = verifyRefreshToken(rawRefreshToken);
    await RefreshSession.updateMany(
      { familyId: payload.familyId, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    );
  } catch {
    // Even if the token is expired or malformed, revoke any matching hashed record.
    await RefreshSession.updateOne(
      { tokenHash, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    );
  }
}

export async function getCurrentUser(userId: string): Promise<SafeUser> {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError("User account not found.", 404, "USER_NOT_FOUND");
  }

  if (!user.isActive) {
    throw new AppError(
      "Your account is inactive. Please contact support.",
      403,
      "ACCOUNT_INACTIVE",
    );
  }

  const [safeUser] = await attachDepartmentsToSafeUsers([user]);
  if (!safeUser) {
    throw new AppError("Failed to serialize user account.", 500, "INTERNAL_ERROR");
  }
  return safeUser;
}
