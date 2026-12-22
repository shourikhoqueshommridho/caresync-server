import type { RequestHandler } from "express";
import {
  createOperatorSlot,
  listOperatorOwnSlots,
  listPublicAvailableSlots,
} from "../services/slotService";
import type { ApiSuccessResponse } from "../types/api";
import type { SlotListResponseData, SlotResponseData } from "../types/booking";
import { AppError } from "../utils/appError";
import {
  validateCreateSlotInput,
  validateSlotListQuery,
} from "../utils/bookingValidator";

export const createSlotController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }

    const input = validateCreateSlotInput(req.body);
    const data = await createOperatorSlot(req.user.id, input);

    const payload: ApiSuccessResponse<SlotResponseData> = {
      success: true,
      message: "Slot created successfully.",
      data,
    };

    res.status(201).json(payload);
  } catch (error) {
    next(error);
  }
};

export const getPublicSlotsController: RequestHandler = async (req, res, next) => {
  try {
    const query = validateSlotListQuery(req.query);
    const data = await listPublicAvailableSlots(query);

    const payload: ApiSuccessResponse<SlotListResponseData> = {
      success: true,
      message: "Available slots retrieved successfully.",
      data,
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const getOperatorSlotsController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }

    const query = validateSlotListQuery(req.query);
    const data = await listOperatorOwnSlots(req.user.id, query);

    const payload: ApiSuccessResponse<SlotListResponseData> = {
      success: true,
      message: "Operator slots retrieved successfully.",
      data,
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
