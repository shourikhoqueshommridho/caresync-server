import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractDatabaseNameFromUri,
  resolveTestMongoConfig,
  shouldDropTestDatabase,
  validateTestDatabaseName,
} from "./testDatabaseSafety";

describe("testDatabaseSafety", () => {
  it("extracts database names safely from mongodb and mongodb+srv URIs", () => {
    assert.equal(
      extractDatabaseNameFromUri("mongodb+srv://user:pass@cluster.example.net/caresync_test?retryWrites=true"),
      "caresync_test",
    );
    assert.equal(
      extractDatabaseNameFromUri("mongodb://127.0.0.1:27017/caresync_test_local"),
      "caresync_test_local",
    );
    assert.equal(
      extractDatabaseNameFromUri("mongodb+srv://user:pass@cluster.example.net/?retryWrites=true"),
      null,
    );
  });

  it("accepts only dedicated CareSync test database names and rejects prod/ambiguous names", () => {
    assert.equal(validateTestDatabaseName("caresync_test").valid, true);
    assert.equal(validateTestDatabaseName("caresync_test_1234_5678").valid, true);
    assert.equal(validateTestDatabaseName("caresync_phase2_test").valid, true);

    assert.equal(validateTestDatabaseName("").valid, false);
    assert.equal(validateTestDatabaseName("caresync").valid, false);
    assert.equal(validateTestDatabaseName("caresync_prod").valid, false);
    assert.equal(validateTestDatabaseName("caresync_test_production").valid, false);
    assert.equal(validateTestDatabaseName("test").valid, false);
    assert.equal(validateTestDatabaseName("mydb").valid, false);
  });

  it("returns null when CARESYNC_TEST_MONGODB_URI is missing (no production fallback)", () => {
    assert.equal(resolveTestMongoConfig(undefined), null);
    assert.equal(resolveTestMongoConfig("   "), null);
  });

  it("rejects non-test URIs without leaking credentials in the error message", () => {
    const secretUri = "mongodb+srv://secret_user:secret_pass@cluster.example.net/caresync_prod?retryWrites=true";
    assert.throws(
      () => resolveTestMongoConfig(secretUri),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        assert.ok(message.includes("Refusing to run integration tests"));
        assert.ok(!message.includes("secret_user"));
        assert.ok(!message.includes("secret_pass"));
        return true;
      },
    );
  });

  it("generates an isolated per-run database name for valid test URIs", () => {
    const config = resolveTestMongoConfig(
      "mongodb+srv://user:pass@cluster.example.net/caresync_test?retryWrites=true",
      { pid: 42, now: 1700000000000 },
    );
    assert.ok(config);
    assert.equal(config.uriDbName, "caresync_test");
    assert.equal(config.targetDbName, "caresync_test_42_1700000000000");
    assert.equal(shouldDropTestDatabase(config.targetDbName), true);
    assert.equal(shouldDropTestDatabase("caresync"), false);
  });
});
