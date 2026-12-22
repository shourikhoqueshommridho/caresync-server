import type { RequestHandler } from "express";
import { getDoctorById, listDoctors } from "../services/doctorService";
import type { ApiSuccessResponse } from "../types/api";
import type { DoctorListResponseData, DoctorResponseData } from "../types/doctor";
import { validateDoctorIdParam, validateDoctorListQuery } from "../utils/doctorValidator";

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
