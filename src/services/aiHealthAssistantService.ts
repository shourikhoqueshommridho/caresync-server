import type { AiChatMessageInput } from "../utils/aiHealthAssistantValidator";
import {
  AI_MEDICAL_DISCLAIMER,
  AI_SYSTEM_INSTRUCTION,
  buildEmergencyGuidanceReply,
  detectEmergencySymptoms,
} from "../utils/aiSafety";
import { AppError } from "../utils/appError";
import { createDefaultAiProvider, type AiProvider } from "./aiProvider";

export interface AiHealthAssistantResponseData {
  reply: string;
  disclaimer: string;
  isEmergency: boolean;
  provider: string;
  model?: string;
}

/**
 * Generates a session-only health education reply.
 * Conversations are NEVER persisted to MongoDB or any server-side store.
 */
export async function generateHealthAssistantReply(
  messages: AiChatMessageInput[],
  provider: AiProvider = createDefaultAiProvider(),
): Promise<AiHealthAssistantResponseData> {
  const latestUserMessage = messages[messages.length - 1];
  const latestText = latestUserMessage?.content ?? "";

  // Screen for life-threatening symptoms BEFORE invoking the AI provider so
  // emergency guidance is returned immediately without risking a delayed or
  // routine response.
  const emergencyCheck = detectEmergencySymptoms(latestText);
  if (emergencyCheck.isEmergency) {
    return {
      reply: buildEmergencyGuidanceReply(emergencyCheck.matchedSignals),
      disclaimer: AI_MEDICAL_DISCLAIMER,
      isEmergency: true,
      provider: "safety-guard",
    };
  }

  if (!provider.isConfigured()) {
    throw new AppError(
      "AI Health Assistant is not configured on the server yet.",
      503,
      "AI_NOT_CONFIGURED",
    );
  }

  const completion = await provider.generateReply({
    systemInstruction: AI_SYSTEM_INSTRUCTION,
    messages,
  });

  return {
    reply: completion.reply,
    disclaimer: AI_MEDICAL_DISCLAIMER,
    isEmergency: false,
    provider: completion.provider,
    model: completion.model,
  };
}
