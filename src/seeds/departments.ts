import { Department } from "../models/Department";
import type { CreateDepartmentInput } from "../types/department";
import { validateCreateDepartmentInput } from "../utils/departmentValidator";

export const REQUIRED_DEPARTMENTS: readonly CreateDepartmentInput[] = [
  {
    name: "Cardiology",
    slug: "cardiology",
    description: "Heart health assessments, blood pressure management, and preventive cardiac care.",
  },
  {
    name: "Neurology",
    slug: "neurology",
    description: "Evaluation and management of headaches, nerve conditions, and movement disorders.",
  },
  {
    name: "Pediatrics",
    slug: "pediatrics",
    description: "Compassionate medical care, growth checkups, and immunizations for children.",
  },
  {
    name: "Dermatology",
    slug: "dermatology",
    description: "Clinical care for skin, hair, and nail conditions including acne and eczema.",
  },
  {
    name: "Orthopedics",
    slug: "orthopedics",
    description: "Diagnosis and recovery plans for joint pain, sports injuries, and bone health.",
  },
  {
    name: "General Medicine",
    slug: "general-medicine",
    description: "Everyday primary care, chronic condition monitoring, and preventive checkups.",
  },
];

export interface ExistingDepartmentRecord {
  id: string;
  name: string;
  slug: string;
  description: string;
  isActive: boolean;
}

export interface DepartmentSeedStore {
  findBySlug(slug: string): Promise<ExistingDepartmentRecord | null>;
  createDepartment(input: CreateDepartmentInput): Promise<ExistingDepartmentRecord>;
  reactivateDepartment(id: string): Promise<ExistingDepartmentRecord>;
}

export interface DepartmentSeedSummary {
  created: string[];
  reactivated: string[];
  unchanged: string[];
  totalRequired: number;
}

/**
 * Idempotently ensures all required departments exist and are active.
 * - Matches by normalized lowercase slug.
 * - Creates only missing departments using the backend's validation rules.
 * - Reactivates inactive required departments without overwriting unrelated fields or IDs.
 * - Never deletes or modifies unrelated departments.
 */
export async function seedRequiredDepartments(
  store: DepartmentSeedStore,
  departments: readonly CreateDepartmentInput[] = REQUIRED_DEPARTMENTS,
): Promise<DepartmentSeedSummary> {
  const created: string[] = [];
  const reactivated: string[] = [];
  const unchanged: string[] = [];

  for (const candidate of departments) {
    const validated = validateCreateDepartmentInput(candidate);
    const normalizedSlug = validated.slug.trim().toLowerCase();
    const existing = await store.findBySlug(normalizedSlug);

    if (!existing) {
      await store.createDepartment({ ...validated, slug: normalizedSlug });
      created.push(normalizedSlug);
      continue;
    }

    if (!existing.isActive) {
      await store.reactivateDepartment(existing.id);
      reactivated.push(normalizedSlug);
      continue;
    }

    unchanged.push(normalizedSlug);
  }

  return {
    created,
    reactivated,
    unchanged,
    totalRequired: departments.length,
  };
}

export function createMongooseDepartmentSeedStore(): DepartmentSeedStore {
  return {
    async findBySlug(slug: string): Promise<ExistingDepartmentRecord | null> {
      const doc = await Department.findOne({ slug: slug.trim().toLowerCase() }).select(
        "name slug description isActive",
      );
      if (!doc) {
        return null;
      }
      return {
        id: doc._id.toString(),
        name: doc.name,
        slug: doc.slug,
        description: doc.description,
        isActive: doc.isActive,
      };
    },

    async createDepartment(input: CreateDepartmentInput): Promise<ExistingDepartmentRecord> {
      const doc = await Department.create({
        name: input.name,
        normalizedName: input.name.trim().toLowerCase(),
        slug: input.slug.trim().toLowerCase(),
        description: input.description,
        isActive: true,
        ...(input.iconUrl !== undefined ? { iconUrl: input.iconUrl } : {}),
      });
      return {
        id: doc._id.toString(),
        name: doc.name,
        slug: doc.slug,
        description: doc.description,
        isActive: doc.isActive,
      };
    },

    async reactivateDepartment(id: string): Promise<ExistingDepartmentRecord> {
      const doc = await Department.findByIdAndUpdate(
        id,
        { $set: { isActive: true } },
        { new: true, runValidators: true },
      ).select("name slug description isActive");

      if (!doc) {
        throw new Error(`Department record disappeared while reactivating: ${id}`);
      }
      return {
        id: doc._id.toString(),
        name: doc.name,
        slug: doc.slug,
        description: doc.description,
        isActive: doc.isActive,
      };
    },
  };
}
