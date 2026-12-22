import { Schema, model, type HydratedDocument, type Types } from "mongoose";
import type { SafeDepartment } from "../types/department";

export interface IDepartment {
  name: string;
  normalizedName: string;
  slug: string;
  description: string;
  iconUrl?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type DepartmentDocument = HydratedDocument<IDepartment>;

const departmentSchema = new Schema<IDepartment>(
  {
    name: {
      type: String,
      required: [true, "Department name is required."],
      trim: true,
      minlength: [2, "Department name must be at least 2 characters."],
      maxlength: [100, "Department name cannot exceed 100 characters."],
    },
    // Lowercase name used by the unique index so "Cardiology" and "cardiology"
    // cannot both be created. Never returned by toSafeDepartment.
    normalizedName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      select: false,
    },
    slug: {
      type: String,
      required: [true, "Slug is required."],
      trim: true,
      lowercase: true,
      match: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must contain lowercase letters, numbers and single hyphens."],
    },
    description: {
      type: String,
      required: [true, "Description is required."],
      trim: true,
      minlength: [10, "Description must be at least 10 characters."],
      maxlength: [1000, "Description cannot exceed 1000 characters."],
    },
    iconUrl: {
      type: String,
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["normalizedName"];
        delete ret["__v"];
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["normalizedName"];
        delete ret["__v"];
        return ret;
      },
    },
  },
);

departmentSchema.index({ slug: 1 }, { unique: true });
departmentSchema.index({ normalizedName: 1 }, { unique: true });
departmentSchema.index({ isActive: 1, name: 1 });

export const Department = model<IDepartment>("Department", departmentSchema);

export function toSafeDepartment(department: DepartmentDocument): SafeDepartment {
  const safe: SafeDepartment = {
    id: (department._id as Types.ObjectId).toString(),
    name: department.name,
    slug: department.slug,
    description: department.description,
    isActive: department.isActive,
    createdAt: department.createdAt.toISOString(),
    updatedAt: department.updatedAt.toISOString(),
  };
  if (department.iconUrl !== undefined && department.iconUrl.length > 0) {
    safe.iconUrl = department.iconUrl;
  }
  return safe;
}
