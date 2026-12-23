import type { RequestHandler } from "express";
import { createContactMessage } from "../services/contactService";
import type { ApiSuccessResponse } from "../types/api";
import type { ContactSubmissionResponseData } from "../types/contact";
import { validateContactSubmission } from "../utils/contactValidator";

export const submitContactMessageController: RequestHandler = async (req, res, next) => {
  try {
    const input = validateContactSubmission(req.body);
    const data = await createContactMessage(input);
    const payload: ApiSuccessResponse<ContactSubmissionResponseData> = {
      success: true,
      message: "Your message has been received. Our support team will review it shortly.",
      data,
    };
    res.status(201).json(payload);
  } catch (error) {
    next(error);
  }
};
