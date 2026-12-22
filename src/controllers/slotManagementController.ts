import type { RequestHandler } from "express";
import {
  deactivateOperatorSlot,
  updateOperatorSlot,
} from "../services/slotManagementService";
import type { ApiSuccessResponse } from "../types/api";
import type { SlotResponseData } from "../types/booking";
import { AppError } from "../utils/appError";
import { validateObjectIdString } from "../utils/commonValidator";

export const updateSlotController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }
    const slotId = validateObjectIdString(req.params["id"], "Slot ID", "INVALID_SLOT_ID");
    const data = await updateOperatorSlot(req.user.id, slotId, req.body);
    const payload: ApiSuccessResponse<SlotResponseData> = {
      success: true,
      message: "Slot updated successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const deactivateSlotController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }
    const slotId = validateObjectIdString(req.params["id"], "Slot ID", "INVALID_SLOT_ID");
    const data = await deactivateOperatorSlot(req.user.id, slotId);
    const payload: ApiSuccessResponse<SlotResponseData> = {
      success: true,
      message: "Slot deactivated successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
