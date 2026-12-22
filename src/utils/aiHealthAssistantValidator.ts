import { AppError } from "./appError";

export type AiChatRole = "user" | "assistant";

export interface AiChatMessageInput {
  role: AiChatRole;
  content: string;
}

export interface ValidatedAiChatRequest {
  messages: AiChatMessageInput[];
}

export const AI_MAX_MESSAGES = 20;
export const AI_MAX_MESSAGE_LENGTH = 2_000;
export const AI_MAX_TOTAL_CHARS = 12_000;

const ALLOWED_ROLES = new Set<AiChatRole>(["user", "assistant"]);

/**
 * Strictly validates an AI Health Assistant chat request body.
 * Rejects empty arrays/messages, disallowed roles (such as "system" or "developer"),
 * oversized histories, and requests that do not end with a user message.
 */
export function validateAiChatRequest(body: unknown): ValidatedAiChatRequest {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError(
      "Request body must be a JSON object containing a messages array.",
      400,
      "INVALID_REQUEST_BODY",
    );
  }

  const record = body as Record<string, unknown>;
  const rawMessages = record["messages"];

  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    throw new AppError(
      "Please provide at least one message in the messages array.",
      400,
      "INVALID_MESSAGES",
    );
  }

  if (rawMessages.length > AI_MAX_MESSAGES) {
    throw new AppError(
      `Conversation exceeds the maximum limit of ${AI_MAX_MESSAGES} messages per request. Start a new chat to continue.`,
      400,
      "TOO_MANY_MESSAGES",
    );
  }

  const validated: AiChatMessageInput[] = [];
  let totalChars = 0;

  for (let i = 0; i < rawMessages.length; i += 1) {
    const rawItem: unknown = rawMessages[i];
    if (typeof rawItem !== "object" || rawItem === null || Array.isArray(rawItem)) {
      throw new AppError(
        `Message at index ${i} must be an object with role and content.`,
        400,
        "INVALID_MESSAGE_FORMAT",
      );
    }

    const item = rawItem as Record<string, unknown>;
    const rawRole = item["role"];
    const rawContent = item["content"];

    if (typeof rawRole !== "string" || !ALLOWED_ROLES.has(rawRole as AiChatRole)) {
      throw new AppError(
        `Invalid role at message index ${i}. Only "user" and "assistant" roles are allowed.`,
        400,
        "INVALID_MESSAGE_ROLE",
      );
    }

    if (typeof rawContent !== "string") {
      throw new AppError(
        `Message content at index ${i} must be a string.`,
        400,
        "INVALID_MESSAGE_CONTENT",
      );
    }

    const content = rawContent.trim();
    if (content.length === 0) {
      throw new AppError(
        "Message content cannot be empty.",
        400,
        "EMPTY_MESSAGE",
      );
    }

    if (content.length > AI_MAX_MESSAGE_LENGTH) {
      throw new AppError(
        `Each message must be ${AI_MAX_MESSAGE_LENGTH} characters or fewer.`,
        400,
        "MESSAGE_TOO_LONG",
      );
    }

    totalChars += content.length;
    if (totalChars > AI_MAX_TOTAL_CHARS) {
      throw new AppError(
        "Conversation text exceeds the maximum allowed size. Start a new chat to continue.",
        400,
        "CONVERSATION_TOO_LARGE",
      );
    }

    validated.push({
      role: rawRole as AiChatRole,
      content,
    });
  }

  const lastMessage = validated[validated.length - 1];
  if (!lastMessage || lastMessage.role !== "user") {
    throw new AppError(
      "The latest message in the conversation must be from the user.",
      400,
      "LAST_MESSAGE_NOT_USER",
    );
  }

  return { messages: validated };
}
