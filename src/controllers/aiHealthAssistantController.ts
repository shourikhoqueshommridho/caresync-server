import type { RequestHandler } from "express";
import { generateHealthAssistantReply } from "../services/aiHealthAssistantService";
import type { ApiSuccessResponse } from "../types/api";
import { validateAiChatRequest } from "../utils/aiHealthAssistantValidator";

export const aiHealthAssistantController: RequestHandler = async (req, res) => {
  const { messages } = validateAiChatRequest(req.body);
  const data = await generateHealthAssistantReply(messages);

  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: data.isEmergency
      ? "Emergency guidance provided."
      : "AI health assistant response generated.",
    data,
  };

  res.status(200).json(response);
};
