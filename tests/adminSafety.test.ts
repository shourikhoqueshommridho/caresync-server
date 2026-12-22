import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateAdminLockout } from "../src/utils/adminSafety";

describe("evaluateAdminLockout", () => {
  it("allows deactivating or changing role of non-admin users", () => {
    assert.deepEqual(
      evaluateAdminLockout({
        targetRole: "PATIENT",
        targetId: "user-2",
        actorId: "admin-1",
        activeAdminCount: 1,
        nextActive: false,
      }),
      { allowed: true },
    );

    assert.deepEqual(
      evaluateAdminLockout({
        targetRole: "OPERATOR",
        targetId: "op-1",
        actorId: "admin-1",
        activeAdminCount: 1,
        nextRole: "PATIENT",
      }),
      { allowed: true },
    );
  });

  it("blocks deactivating the last active admin (regression test)", () => {
    const decision = evaluateAdminLockout({
      targetRole: "ADMIN",
      targetId: "admin-2",
      actorId: "admin-1",
      activeAdminCount: 1,
      nextActive: false,
    });
    assert.equal(decision.allowed, false);
    if (!decision.allowed) {
      assert.equal(decision.code, "LAST_ADMIN_LOCKOUT");
      assert.equal(decision.statusCode, 409);
    }
  });

  it("blocks demoting the last active admin (regression test)", () => {
    const decision = evaluateAdminLockout({
      targetRole: "ADMIN",
      targetId: "admin-2",
      actorId: "admin-1",
      activeAdminCount: 1,
      nextRole: "PATIENT",
    });
    assert.equal(decision.allowed, false);
    if (!decision.allowed) {
      assert.equal(decision.code, "LAST_ADMIN_LOCKOUT");
      assert.equal(decision.statusCode, 409);
    }
  });

  it("blocks an admin from removing their own access even when another admin exists", () => {
    const decision = evaluateAdminLockout({
      targetRole: "ADMIN",
      targetId: "admin-1",
      actorId: "admin-1",
      activeAdminCount: 2,
      nextActive: false,
    });
    assert.equal(decision.allowed, false);
    if (!decision.allowed) {
      assert.equal(decision.code, "SELF_ADMIN_LOCKOUT");
      assert.equal(decision.statusCode, 403);
    }
  });

  it("allows deactivating or demoting another admin when multiple active admins exist", () => {
    assert.deepEqual(
      evaluateAdminLockout({
        targetRole: "ADMIN",
        targetId: "admin-2",
        actorId: "admin-1",
        activeAdminCount: 2,
        nextActive: false,
      }),
      { allowed: true },
    );
  });
});
