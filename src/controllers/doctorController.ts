import type { RequestHandler } from "express";
import { getDoctorById, listDoctors, listFeaturedDoctors } from "../services/doctorService";
import type { ApiSuccessResponse } from "../types/api";
import type {
  DoctorListResponseData,
  DoctorResponseData,
  FeaturedDoctorsResponseData,
} from "../types/doctor";
import {
  validateDoctorIdParam,
  validateDoctorListQuery,
  validateFeaturedDoctorsQuery,
} from "../utils/doctorValidator";

export const listFeaturedDoctorsController: RequestHandler = async (req, res, next) => {
  try {
    const query = validateFeaturedDoctorsQuery(req.query);
    const data = await listFeaturedDoctors(query);
    const payload: ApiSuccessResponse<FeaturedDoctorsResponseData> = {
      success: true,
      message: "Featured doctors retrieved successfully.",
      data,
    };
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const listDoctorsController: RequestHandler = async (req, res, next) => {
  try {
    const query = validateDoctorListQuery(req.query);
    const data = await listDoctors(query);
    const payload: ApiSuccessResponse<DoctorListResponseData> = {
      success: true,
      message: "Doctors retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const getDoctorController: RequestHandler = async (req, res, next) => {
  try {
    const id = validateDoctorIdParam(req.params["id"]);
    const data = await getDoctorById(id);
    const payload: ApiSuccessResponse<DoctorResponseData> = {
      success: true,
      message: "Doctor retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
