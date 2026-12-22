import { Schema, model, type HydratedDocument, type Types } from "mongoose";
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "../types/booking";
import {
  OPERATOR_APPROVAL_STATUSES,
  USER_ROLES,
  type OperatorApprovalStatus,
  type SafeUser,
  type UserRole,
} from "../types/auth";

export type AuthProvider = "LOCAL" | "GOOGLE" | "LOCAL_AND_GOOGLE";

export interface IUser {
  name: string;
  email: string;
  password?: string;
  googleId?: string;
  authProvider?: AuthProvider;
  profileImage?: string;
  role: UserRole | "USER";
  operatorApprovalStatus?: OperatorApprovalStatus;
  isActive: boolean;
  // Optional self-service profile fields. Writes are restricted to an explicit
  // allowlist in profileService; role/status/approval are never writable here.
  phone?: string;
  bio?: string;
  location?: string;
  departmentId?: Types.ObjectId;
  specialties?: string[];
  consultationFeeMinorUnits?: number;
  consultationCurrency?: SupportedCurrency;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<IUser>;

/**
 * Normalizes legacy "USER" records to "PATIENT" so existing documents
 * remain compatible without breaking authentication.
 */
export function normalizeUserRole(rawRole: string): UserRole {
  if (rawRole === "USER" || rawRole === "PATIENT") {
    return "PATIENT";
  }
  if (rawRole === "OPERATOR") {
    return "OPERATOR";
  }
  if (rawRole === "ADMIN") {
    return "ADMIN";
  }
  return "PATIENT";
}

const userSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: [true, "Name is required."],
      trim: true,
      minlength: [2, "Name must be at least 2 characters long."],
      maxlength: [100, "Name cannot exceed 100 characters."],
    },
    email: {
      type: String,
      required: [true, "Email is required."],
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    password: {
      type: String,
      required: false,
      select: false,
    },
    googleId: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
    },
    authProvider: {
      type: String,
      enum: ["LOCAL", "GOOGLE", "LOCAL_AND_GOOGLE"],
      default: "LOCAL",
    },
    profileImage: {
      type: String,
      trim: true,
    },
    role: {
      type: String,
      enum: [...USER_ROLES, "USER"],
      default: "PATIENT",
      required: true,
    },
    operatorApprovalStatus: {
      type: String,
      enum: OPERATOR_APPROVAL_STATUSES,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true,
    },
    phone: {
      type: String,
      trim: true,
      maxlength: [30, "Phone number cannot exceed 30 characters."],
    },
    bio: {
      type: String,
      trim: true,
      maxlength: [1000, "Bio cannot exceed 1000 characters."],
    },
    location: {
      type: String,
      trim: true,
      maxlength: [150, "Location cannot exceed 150 characters."],
    },
    departmentId: {
      type: Schema.Types.ObjectId,
      ref: "Department",
    },
    specialties: {
      type: [String],
      default: undefined,
      validate: {
        validator: (values: string[]) => values.length <= 20,
        message: "At most 20 specialties are allowed.",
      },
    },
    consultationFeeMinorUnits: {
      type: Number,
      min: [0, "Consultation fee cannot be negative."],
      validate: {
        validator: (value: number) => Number.isSafeInteger(value),
        message: "Consultation fee must be an integer number of minor units.",
      },
    },
    consultationCurrency: {
      type: String,
      enum: SUPPORTED_CURRENCIES,
      uppercase: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["password"];
        delete ret["googleId"];
        delete ret["__v"];
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["password"];
        delete ret["googleId"];
        delete ret["__v"];
        return ret;
      },
    },
  },
);

// Support the public doctor directory's mandatory approved/active filter
// combined with its most common sort/filter fields.
userSchema.index({ role: 1, operatorApprovalStatus: 1, isActive: 1, name: 1 });
userSchema.index({ role: 1, operatorApprovalStatus: 1, isActive: 1, consultationFeeMinorUnits: 1 });
userSchema.index({ role: 1, operatorApprovalStatus: 1, isActive: 1, departmentId: 1 });

export const User = model<IUser>("User", userSchema);

export function toSafeUser(user: UserDocument): SafeUser {
  const objectId = user._id as Types.ObjectId;
  const role = normalizeUserRole(user.role);

  const safeUser: SafeUser = {
    id: objectId.toString(),
    name: user.name,
    email: user.email,
    role,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };

  if (user.profileImage !== undefined && user.profileImage.length > 0) {
    safeUser.profileImage = user.profileImage;
  }

  if (role === "OPERATOR") {
    safeUser.operatorApprovalStatus = user.operatorApprovalStatus ?? "PENDING";
  }

  return safeUser;
}
