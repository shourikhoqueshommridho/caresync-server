import type { RequestHandler } from "express";
import {
  createDepartment,
  deactivateDepartment,
  getDepartmentBySlug,
  listDepartments,
  updateDepartment,
} from "../services/departmentService";
import type { ApiSuccessResponse } from "../types/api";
import type {
  DepartmentListResponseData,
  DepartmentResponseData,
} from "../types/department";
import {
  validateCreateDepartmentInput,
  validateDepartmentListQuery,
  validateDepartmentSlugParam,
  validateUpdateDepartmentInput,
} from "../utils/departmentValidator";
import { validateObjectIdString } from "../utils/commonValidator";

export const listPublicDepartments: RequestHandler = async (req, res, next) => {
  try {
    const query = validateDepartmentListQuery(req.query);
    const data = await listDepartments(query, false);
    const payload: ApiSuccessResponse<DepartmentListResponseData> = {
      success: true,
      message: "Departments retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const getPublicDepartmentBySlug: RequestHandler = async (req, res, next) => {
  try {
    const slug = validateDepartmentSlugParam(req.params["slug"]);
    const data = await getDepartmentBySlug(slug, false);
    const payload: ApiSuccessResponse<DepartmentResponseData> = {
      success: true,
      message: "Department retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminCreateDepartment: RequestHandler = async (req, res, next) => {
  try {
    const input = validateCreateDepartmentInput(req.body);
    const data = await createDepartment(input);
    const payload: ApiSuccessResponse<DepartmentResponseData> = {
      success: true,
      message: "Department created successfully.",
      data,
    };
    res.status(201).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminListDepartments: RequestHandler = async (req, res, next) => {
  try {
    const query = validateDepartmentListQuery(req.query);
    const data = await listDepartments(query, true);
    const payload: ApiSuccessResponse<DepartmentListResponseData> = {
      success: true,
      message: "Departments retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminUpdateDepartment: RequestHandler = async (req, res, next) => {
  try {
    const id = validateObjectIdString(req.params["id"], "Department ID", "INVALID_DEPARTMENT_ID");
    const input = validateUpdateDepartmentInput(req.body);
    const data = await updateDepartment(id, input);
    const payload: ApiSuccessResponse<DepartmentResponseData> = {
      success: true,
      message: "Department updated successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminDeactivateDepartment: RequestHandler = async (req, res, next) => {
  try {
    const id = validateObjectIdString(req.params["id"], "Department ID", "INVALID_DEPARTMENT_ID");
    const data = await deactivateDepartment(id);
    const payload: ApiSuccessResponse<DepartmentResponseData> = {
      success: true,
      message: "Department deactivated successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
