import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateRegisterInput } from "../src/utils/authValidator";
import { validateUpdateProfileInput } from "../src/utils/profileValidator";
import { AppError } from "../src/utils/appError";

const VALID_DEPARTMENT_ID = "507f1f77bcf86cd799439011";

describe("operator department selection validation", () => {
  it("requires departmentId when registering as OPERATOR", () => {
    assert.throws(
      () =>
        validateRegisterInput({
          name: "Dr. Ayesha Rahman",
          email: "ayesha@example.com",
          password: "Password1",
          role: "OPERATOR",
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.statusCode === 400 &&
        error.code === "VALIDATION_ERROR",
    );
  });

  it("rejects malformed departmentId during OPERATOR registration", () => {
    assert.throws(
      () =>
        validateRegisterInput({
          name: "Dr. Ayesha Rahman",
          email: "ayesha@example.com",
          password: "Password1",
          role: "OPERATOR",
          departmentId: "not-a-valid-object-id",
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.statusCode === 400 &&
        error.code === "VALIDATION_ERROR",
    );
  });

  it("accepts valid departmentId during OPERATOR registration", () => {
    const input = validateRegisterInput({
      name: "Dr. Ayesha Rahman",
      email: "ayesha@example.com",
      password: "Password1",
      role: "OPERATOR",
      departmentId: VALID_DEPARTMENT_ID,
    });

    assert.equal(input.role, "OPERATOR");
    assert.equal(input.departmentId, VALID_DEPARTMENT_ID);
  });

  it("keeps PATIENT registration unaffected when departmentId is omitted", () => {
    const input = validateRegisterInput({
      name: "Rafi Ahmed",
      email: "rafi@example.com",
      password: "Password1",
      role: "PATIENT",
    });

    assert.equal(input.role, "PATIENT");
    assert.equal(input.departmentId, undefined);
  });

  it("allows OPERATOR profile updates to set departmentId", () => {
    const input = validateUpdateProfileInput(
      { departmentId: VALID_DEPARTMENT_ID },
      "OPERATOR",
    );
    assert.equal(input.departmentId, VALID_DEPARTMENT_ID);
  });

  it("blocks PATIENT profile updates from setting departmentId", () => {
    assert.throws(
      () =>
        validateUpdateProfileInput(
          { departmentId: VALID_DEPARTMENT_ID },
          "PATIENT",
        ),
      (error: unknown) =>
        error instanceof AppError &&
        error.statusCode === 403 &&
        error.code === "FORBIDDEN",
    );
  });
});
