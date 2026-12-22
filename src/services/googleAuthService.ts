import type { Types } from "mongoose";
import { Department } from "../models/Department";
import { User, type IUser, type UserDocument } from "../models/User";
import type { PublicRegistrationRole } from "../types/auth";
import { AppError } from "../utils/appError";
import {
  isValidObjectIdString,
  type GoogleIdentity,
} from "../utils/googleOAuth";

export interface GoogleUserStore {
  findByGoogleId(googleId: string): Promise<UserDocument | null>;
  findByEmail(email: string): Promise<UserDocument | null>;
  findActiveDepartmentById?: (departmentId: string) => Promise<Types.ObjectId | null>;
  create(data: Omit<IUser, "createdAt" | "updatedAt">): Promise<UserDocument>;
  save(user: UserDocument): Promise<UserDocument>;
}

const defaultGoogleUserStore: GoogleUserStore = {
  findByGoogleId: (googleId) => User.findOne({ googleId }),
  findByEmail: (email) => User.findOne({ email: email.toLowerCase() }),
  findActiveDepartmentById: async (departmentId) => {
    const dept = await Department.findOne({
      _id: departmentId,
      isActive: true,
    })
      .select("_id")
      .lean();
    return dept ? dept._id : null;
  },
  create: (data) => User.create(data),
  save: (user) => user.save(),
};

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function assertAccountActive(user: UserDocument): void {
  if (!user.isActive) {
    throw new AppError(
      "Your account is inactive. Please contact support.",
      403,
      "ACCOUNT_INACTIVE",
    );
  }
}

export interface ResolveGoogleUserOptions {
  departmentId?: string;
}

/**
 * Resolves a verified Google identity to a CareSync User document.
 *
 * Rules:
 * 1. Reject unverified emails or missing stable `sub` identifiers.
 * 2. Look up by stable `googleId` first (never email alone for returning users).
 * 3. Safely link an existing local account with the same verified email,
 *    preserving its role, approval status, departmentId, and password.
 * 4. Reject if an existing email is linked to a different Google `sub`.
 * 5. New accounts default to PATIENT; explicit OPERATOR signup starts PENDING
 *    and saves a validated active `departmentId` when provided.
 *    ADMIN accounts can never be created via Google.
 * 6. Handle concurrent first-time signup races on duplicate-key (11000).
 */
export async function resolveOrCreateGoogleUser(
  identity: GoogleIdentity,
  requestedRole: PublicRegistrationRole,
  store: GoogleUserStore = defaultGoogleUserStore,
  options: ResolveGoogleUserOptions = {},
): Promise<{ user: UserDocument; isNew: boolean; wasLinked: boolean }> {
  if (!identity.sub || !identity.email) {
    throw new AppError(
      "Invalid Google identity response.",
      401,
      "GOOGLE_IDENTITY_INVALID",
    );
  }

  if (!identity.emailVerified) {
    throw new AppError(
      "Your Google email address must be verified before signing in.",
      403,
      "GOOGLE_EMAIL_UNVERIFIED",
    );
  }

  const normalizedEmail = identity.email.trim().toLowerCase();

  const byGoogleId = await store.findByGoogleId(identity.sub);
  if (byGoogleId) {
    assertAccountActive(byGoogleId);
    return { user: byGoogleId, isNew: false, wasLinked: false };
  }

  const byEmail = await store.findByEmail(normalizedEmail);
  if (byEmail) {
    assertAccountActive(byEmail);

    if (byEmail.googleId && byEmail.googleId !== identity.sub) {
      throw new AppError(
        "This email is already linked to a different Google account.",
        409,
        "GOOGLE_ACCOUNT_CONFLICT",
      );
    }

    byEmail.googleId = identity.sub;
    byEmail.authProvider =
      byEmail.authProvider === "GOOGLE" ? "GOOGLE" : "LOCAL_AND_GOOGLE";
    if (!byEmail.profileImage && identity.picture) {
      byEmail.profileImage = identity.picture;
    }
    const saved = await store.save(byEmail);
    return { user: saved, isNew: false, wasLinked: true };
  }

  const safeRole: PublicRegistrationRole =
    requestedRole === "OPERATOR" ? "OPERATOR" : "PATIENT";

  let verifiedDepartmentId: Types.ObjectId | undefined;
  if (safeRole === "OPERATOR" && options.departmentId !== undefined) {
    const trimmedDeptId = options.departmentId.trim();
    if (!isValidObjectIdString(trimmedDeptId)) {
      throw new AppError(
        "Please select a valid active medical department.",
        400,
        "INVALID_DEPARTMENT",
      );
    }

    const findDept =
      store.findActiveDepartmentById ?? defaultGoogleUserStore.findActiveDepartmentById;
    const deptId = findDept ? await findDept(trimmedDeptId) : null;
    if (!deptId) {
      throw new AppError(
        "Selected medical department was not found or is inactive.",
        400,
        "INVALID_DEPARTMENT",
      );
    }
    verifiedDepartmentId = deptId;
  }

  const newUserData: Omit<IUser, "createdAt" | "updatedAt"> = {
    name: identity.name.trim().slice(0, 100),
    email: normalizedEmail,
    googleId: identity.sub,
    authProvider: "GOOGLE",
    role: safeRole,
    isActive: true,
    ...(safeRole === "OPERATOR" ? { operatorApprovalStatus: "PENDING" as const } : {}),
    ...(verifiedDepartmentId ? { departmentId: verifiedDepartmentId } : {}),
    ...(identity.picture ? { profileImage: identity.picture } : {}),
  };

  try {
    const created = await store.create(newUserData);
    return { user: created, isNew: true, wasLinked: false };
  } catch (error) {
    if (!isDuplicateKeyError(error)) {
      throw error;
    }

    // Recover cleanly from concurrent first-time signups with same sub/email.
    const racedBySub = await store.findByGoogleId(identity.sub);
    if (racedBySub) {
      assertAccountActive(racedBySub);
      return { user: racedBySub, isNew: false, wasLinked: false };
    }

    const racedByEmail = await store.findByEmail(normalizedEmail);
    if (racedByEmail) {
      assertAccountActive(racedByEmail);
      if (racedByEmail.googleId && racedByEmail.googleId !== identity.sub) {
        throw new AppError(
          "This email is already linked to a different Google account.",
          409,
          "GOOGLE_ACCOUNT_CONFLICT",
        );
      }
      return { user: racedByEmail, isNew: false, wasLinked: false };
    }

    throw error;
  }
}
