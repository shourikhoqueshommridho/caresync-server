import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  REQUIRED_DEPARTMENTS,
  seedRequiredDepartments,
  type DepartmentSeedStore,
  type ExistingDepartmentRecord,
} from "../src/seeds/departments";
import { validateCreateDepartmentInput } from "../src/utils/departmentValidator";
import { validateDoctorListQuery } from "../src/utils/doctorValidator";

class InMemoryDepartmentSeedStore implements DepartmentSeedStore {
  public readonly records = new Map<string, ExistingDepartmentRecord>();
  private counter = 1;

  constructor(initial: ExistingDepartmentRecord[] = []) {
    for (const record of initial) {
      this.records.set(record.slug.toLowerCase(), { ...record });
    }
  }

  async findBySlug(slug: string): Promise<ExistingDepartmentRecord | null> {
    const found = this.records.get(slug.trim().toLowerCase());
    return found ? { ...found } : null;
  }

  async createDepartment(input: {
    name: string;
    slug: string;
    description: string;
    iconUrl?: string;
  }): Promise<ExistingDepartmentRecord> {
    const normalizedSlug = input.slug.trim().toLowerCase();
    if (this.records.has(normalizedSlug)) {
      throw new Error(`Duplicate department slug: ${normalizedSlug}`);
    }
    const created: ExistingDepartmentRecord = {
      id: `dept_${String(this.counter++).padStart(4, "0")}`,
      name: input.name,
      slug: normalizedSlug,
      description: input.description,
      isActive: true,
    };
    this.records.set(normalizedSlug, created);
    return { ...created };
  }

  async reactivateDepartment(id: string): Promise<ExistingDepartmentRecord> {
    for (const [key, record] of this.records.entries()) {
      if (record.id === id) {
        const updated: ExistingDepartmentRecord = { ...record, isActive: true };
        this.records.set(key, updated);
        return { ...updated };
      }
    }
    throw new Error(`Department not found: ${id}`);
  }
}

describe("seedRequiredDepartments", () => {
  it("defines the exact six required departments with valid slugs and descriptions", () => {
    const expected = [
      ["Cardiology", "cardiology"],
      ["Neurology", "neurology"],
      ["Pediatrics", "pediatrics"],
      ["Dermatology", "dermatology"],
      ["Orthopedics", "orthopedics"],
      ["General Medicine", "general-medicine"],
    ];

    assert.equal(REQUIRED_DEPARTMENTS.length, 6);
    for (let i = 0; i < expected.length; i++) {
      const candidate = REQUIRED_DEPARTMENTS[i];
      const [name, slug] = expected[i]!;
      assert.ok(candidate);
      const validated = validateCreateDepartmentInput(candidate);
      assert.equal(validated.name, name);
      assert.equal(validated.slug, slug);
      assert.ok(validated.description.length >= 10);
    }
  });

  it("creates all six missing departments as active records", async () => {
    const store = new InMemoryDepartmentSeedStore();
    const summary = await seedRequiredDepartments(store);

    assert.equal(summary.created.length, 6);
    assert.deepEqual(summary.reactivated, []);
    assert.deepEqual(summary.unchanged, []);
    assert.equal(summary.totalRequired, 6);
    assert.equal(store.records.size, 6);

    for (const dept of REQUIRED_DEPARTMENTS) {
      const saved = await store.findBySlug(dept.slug);
      assert.ok(saved, `Expected ${dept.slug} to exist`);
      assert.equal(saved.isActive, true);
      assert.equal(saved.name, dept.name);
    }
  });

  it("is idempotent when executed multiple times without creating duplicates", async () => {
    const store = new InMemoryDepartmentSeedStore();

    const first = await seedRequiredDepartments(store);
    const idsAfterFirst = new Map<string, string>();
    for (const [slug, record] of store.records.entries()) {
      idsAfterFirst.set(slug, record.id);
    }

    const second = await seedRequiredDepartments(store);

    assert.equal(first.created.length, 6);
    assert.deepEqual(second.created, []);
    assert.deepEqual(second.reactivated, []);
    assert.equal(second.unchanged.length, 6);
    assert.equal(store.records.size, 6);

    for (const [slug, id] of idsAfterFirst.entries()) {
      assert.equal(store.records.get(slug)?.id, id);
    }
  });

  it("reactivates an inactive required department while preserving its ID and description", async () => {
    const existingId = "507f1f77bcf86cd799439011";
    const existingDescription = "Custom clinic cardiology description preserved during reactivation.";
    const store = new InMemoryDepartmentSeedStore([
      {
        id: existingId,
        name: "Cardiology",
        slug: "cardiology",
        description: existingDescription,
        isActive: false,
      },
    ]);

    const summary = await seedRequiredDepartments(store);

    assert.deepEqual(summary.reactivated, ["cardiology"]);
    assert.equal(summary.created.length, 5);
    assert.deepEqual(summary.unchanged, []);

    const cardiology = await store.findBySlug("cardiology");
    assert.ok(cardiology);
    assert.equal(cardiology.id, existingId);
    assert.equal(cardiology.description, existingDescription);
    assert.equal(cardiology.isActive, true);
  });

  it("never deletes or modifies unrelated existing departments", async () => {
    const store = new InMemoryDepartmentSeedStore([
      {
        id: "507f1f77bcf86cd799439099",
        name: "Pulmonology",
        slug: "pulmonology",
        description: "Respiratory care and lung wellness consultations.",
        isActive: false,
      },
    ]);

    await seedRequiredDepartments(store);

    assert.equal(store.records.size, 7);
    const unrelated = await store.findBySlug("pulmonology");
    assert.ok(unrelated);
    assert.equal(unrelated.id, "507f1f77bcf86cd799439099");
    assert.equal(unrelated.isActive, false);
  });

  it("accepts all six required department slugs in doctor directory query validation", () => {
    for (const dept of REQUIRED_DEPARTMENTS) {
      const parsed = validateDoctorListQuery({
        department: dept.slug,
        page: "1",
        limit: "6",
        sort: "name",
      });
      assert.equal(parsed.department, dept.slug);
      assert.equal(parsed.page, 1);
      assert.equal(parsed.limit, 6);
    }
  });
});
