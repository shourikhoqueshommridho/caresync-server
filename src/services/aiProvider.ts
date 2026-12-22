import { env } from "../config/env";
import type { AiChatMessageInput } from "../utils/aiHealthAssistantValidator";
import { AppError } from "../utils/appError";

export interface AiCompletionRequest {
  systemInstruction: string;
  messages: AiChatMessageInput[];
  timeoutMs?: number;
  maxOutputTokens?: number;
}

export interface AiCompletionResult {
  reply: string;
  provider: string;
  model: string;
}

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  generateReply(request: AiCompletionRequest): Promise<AiCompletionResult>;
}

export interface GeminiProviderConfig {
  apiKey?: string | undefined;
  model: string;
  timeoutMs: number;
  maxOutputTokens: number;
  baseUrl?: string | undefined;
}

const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

interface GeminiResponsePart {
  text?: string;
  thought?: boolean;
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: GeminiResponsePart[];
    };
    finishReason?: string;
  }>;
  promptFeedback?: {
    blockReason?: string;
  };
  error?: {
    code?: number;
    status?: string;
    message?: string;
  };
}

/**
 * Normalizes a configured Gemini model identifier by trimming whitespace and
 * stripping an accidental leading `models/` prefix so it never double-prefixes
 * or URL-encodes a slash into the REST endpoint path.
 */
export function normalizeGeminiModelId(rawModel: string): string {
  const trimmed = rawModel.trim().replace(/^models\//i, "");
  return trimmed;
}

/**
 * Builds the Gemini `generationConfig` while omitting deprecated sampling
 * parameters (such as `temperature`) that are rejected or unsupported on
 * Gemini 3+ models (including `gemini-3.8-flash`).
 */
export function buildGeminiGenerationConfig(
  model: string,
  maxOutputTokens: number,
): Record<string, unknown> {
  const normalized = normalizeGeminiModelId(model).toLowerCase();
  const isGemini3OrNewer = /^gemini-(?:[3-9]|\d{2,})(?:[.-]|$)/.test(normalized);

  if (isGemini3OrNewer) {
    return {
      maxOutputTokens,
    };
  }

  return {
    temperature: 0.4,
    maxOutputTokens,
  };
}

function sanitizeUpstreamMessage(raw: unknown): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return undefined;
  }
  // Never echo potential keys or long payloads into logs.
  return cleaned.replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED]").slice(0, 200);
}

function logGeminiDiagnostic(
  level: "info" | "warn",
  details: {
    event: string;
    model: string;
    timeoutMs: number;
    durationMs: number;
    httpStatus?: number;
    errorName?: string;
    upstreamStatus?: string;
    upstreamMessage?: string;
  },
): void {
  const parts = [
    `event=${details.event}`,
    `model=${details.model}`,
    `timeoutMs=${details.timeoutMs}`,
    `durationMs=${details.durationMs}`,
  ];
  if (details.httpStatus !== undefined) {
    parts.push(`httpStatus=${details.httpStatus}`);
  }
  if (details.errorName) {
    parts.push(`errorName=${details.errorName}`);
  }
  if (details.upstreamStatus) {
    parts.push(`upstreamStatus=${details.upstreamStatus}`);
  }
  if (details.upstreamMessage) {
    parts.push(`upstreamMessage="${details.upstreamMessage}"`);
  }

  const line = `[CareSync][Gemini] ${parts.join(" ")}`;
  if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

/**
 * Official Google Gemini REST API provider adapter.
 * Uses server-side `x-goog-api-key` header (never query params, never exposed to client).
 * Keeps provider logic isolated behind `AiProvider` so the backend can adopt another
 * provider or official SDK later without changing controller/service contracts.
 */
export class GeminiProvider implements AiProvider {
  readonly name = "gemini";
  readonly model: string;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private readonly maxOutputTokens: number;
  private readonly baseUrl: string;

  constructor(config?: Partial<GeminiProviderConfig>) {
    this.apiKey = config?.apiKey ?? env.geminiApiKey;
    this.model = normalizeGeminiModelId(config?.model ?? env.geminiModel);
    this.timeoutMs = config?.timeoutMs ?? env.geminiTimeoutMs;
    this.maxOutputTokens = config?.maxOutputTokens ?? env.geminiMaxOutputTokens;
    this.baseUrl = (config?.baseUrl ?? DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, "");
  }

  isConfigured(): boolean {
    return typeof this.apiKey === "string" && this.apiKey.trim().length > 0;
  }

  async generateReply(request: AiCompletionRequest): Promise<AiCompletionResult> {
    if (!this.isConfigured() || !this.apiKey) {
      throw new AppError(
        "AI Health Assistant is not configured on the server yet.",
        503,
        "AI_NOT_CONFIGURED",
      );
    }

    if (!this.model) {
      throw new AppError(
        "GEMINI_MODEL is empty or invalid on the server.",
        503,
        "AI_MODEL_INVALID",
      );
    }

    const endpoint = `${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`;
    const timeoutMs = request.timeoutMs ?? this.timeoutMs;
    const maxOutputTokens = request.maxOutputTokens ?? this.maxOutputTokens;
    const startedAt = Date.now();

    const payload = {
      systemInstruction: {
        parts: [{ text: request.systemInstruction }],
      },
      contents: request.messages.map((message) => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: message.content }],
      })),
      generationConfig: buildGeminiGenerationConfig(this.model, maxOutputTokens),
    };

    const controller = new AbortController();
    let timedOut = false;
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    let response: Response;
    try {
      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey.trim(),
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch (error) {
        const durationMs = Date.now() - startedAt;
        const errorName = error instanceof Error ? error.name : "UnknownError";
        const isOurTimeout = timedOut || errorName === "TimeoutError";

        logGeminiDiagnostic("warn", {
          event: isOurTimeout ? "timeout" : "network_error",
          model: this.model,
          timeoutMs,
          durationMs,
          errorName,
        });

        throw new AppError(
          isOurTimeout
            ? "The AI service took too long to respond. Please try again."
            : "Unable to connect to the AI service right now. Please try again shortly.",
          isOurTimeout ? 504 : 502,
          isOurTimeout ? "AI_PROVIDER_TIMEOUT" : "AI_PROVIDER_UNAVAILABLE",
        );
      }

      if (!response.ok) {
        const durationMs = Date.now() - startedAt;
        let upstreamStatus: string | undefined;
        let upstreamMessage: string | undefined;

        try {
          const errorBody = (await response.json()) as GeminiGenerateContentResponse;
          upstreamStatus =
            typeof errorBody.error?.status === "string"
              ? errorBody.error.status.slice(0, 64)
              : undefined;
          upstreamMessage = sanitizeUpstreamMessage(errorBody.error?.message);
        } catch {
          // Non-JSON upstream error body; keep diagnostics sanitized.
        }

        logGeminiDiagnostic("warn", {
          event: "http_error",
          model: this.model,
          timeoutMs,
          durationMs,
          httpStatus: response.status,
          ...(upstreamStatus ? { upstreamStatus } : {}),
          ...(upstreamMessage ? { upstreamMessage } : {}),
        });

        if (response.status === 429) {
          throw new AppError(
            "The AI service is temporarily busy. Please wait a moment and try again.",
            429,
            "AI_PROVIDER_RATE_LIMITED",
          );
        }

        if (response.status === 401 || response.status === 403) {
          throw new AppError(
            "AI provider authentication failed. Please contact the administrator.",
            503,
            "AI_PROVIDER_AUTH_ERROR",
          );
        }

        if (response.status === 404) {
          throw new AppError(
            "The configured AI model could not be found or is unavailable for this API key.",
            502,
            "AI_MODEL_NOT_FOUND",
          );
        }

        if (response.status === 400) {
          throw new AppError(
            "The AI request was rejected by the provider. Please verify the model configuration or try rephrasing your question.",
            502,
            "AI_PROVIDER_BAD_REQUEST",
          );
        }

        if (response.status >= 500) {
          throw new AppError(
            "The AI service is temporarily unavailable. Please try again shortly.",
            503,
            "AI_PROVIDER_UNAVAILABLE",
          );
        }

        throw new AppError(
          "The AI service could not process this request. Please try rephrasing your question.",
          502,
          "AI_PROVIDER_ERROR",
        );
      }

      let data: GeminiGenerateContentResponse;
      try {
        data = (await response.json()) as GeminiGenerateContentResponse;
      } catch (error) {
        const durationMs = Date.now() - startedAt;
        const errorName = error instanceof Error ? error.name : "ParseError";
        const isOurTimeout = timedOut || errorName === "TimeoutError";

        logGeminiDiagnostic("warn", {
          event: isOurTimeout ? "timeout_reading_body" : "invalid_json",
          model: this.model,
          timeoutMs,
          durationMs,
          httpStatus: response.status,
          errorName,
        });

        throw new AppError(
          isOurTimeout
            ? "The AI service took too long to respond. Please try again."
            : "The AI service returned an unreadable response.",
          isOurTimeout ? 504 : 502,
          isOurTimeout ? "AI_PROVIDER_TIMEOUT" : "AI_PROVIDER_INVALID_RESPONSE",
        );
      }

      const durationMs = Date.now() - startedAt;
      const firstCandidate = Array.isArray(data.candidates) ? data.candidates[0] : undefined;
      const finishReason =
        typeof firstCandidate?.finishReason === "string"
          ? firstCandidate.finishReason.trim().toUpperCase()
          : undefined;
      const parts = firstCandidate?.content?.parts;
      const replyText = Array.isArray(parts)
        ? parts
            .filter((part) => part !== null && typeof part === "object" && part.thought !== true)
            .map((part) => (typeof part.text === "string" ? part.text : ""))
            .join("")
            .trim()
        : "";

      if (finishReason === "MAX_TOKENS") {
        logGeminiDiagnostic("warn", {
          event: "truncated_max_tokens",
          model: this.model,
          timeoutMs,
          durationMs,
          httpStatus: response.status,
          upstreamStatus: finishReason,
        });

        throw new AppError(
          "The AI response was cut off before finishing. Please try asking a shorter or more specific question.",
          502,
          "AI_RESPONSE_TRUNCATED",
        );
      }

      if (!replyText) {
        const blockReason =
          data.promptFeedback?.blockReason ??
          (finishReason &&
          ["SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST"].includes(finishReason)
            ? finishReason
            : undefined);

        if (blockReason) {
          logGeminiDiagnostic("warn", {
            event: "blocked",
            model: this.model,
            timeoutMs,
            durationMs,
            httpStatus: response.status,
            upstreamStatus: String(blockReason).slice(0, 64),
          });
          throw new AppError(
            "This question could not be answered due to safety restrictions. Please consult a healthcare professional or rephrase your question.",
            422,
            "AI_RESPONSE_BLOCKED",
          );
        }

        logGeminiDiagnostic("warn", {
          event: "empty_response",
          model: this.model,
          timeoutMs,
          durationMs,
          httpStatus: response.status,
          ...(finishReason ? { upstreamStatus: finishReason.slice(0, 64) } : {}),
        });

        throw new AppError(
          "The AI service returned an empty response. Please try again.",
          502,
          "AI_PROVIDER_INVALID_RESPONSE",
        );
      }

      logGeminiDiagnostic("info", {
        event: "success",
        model: this.model,
        timeoutMs,
        durationMs,
        httpStatus: response.status,
        ...(finishReason ? { upstreamStatus: finishReason.slice(0, 64) } : {}),
      });

      return {
        reply: replyText,
        provider: this.name,
        model: this.model,
      };
    } finally {
      clearTimeout(timeoutHandle);
    }
  }
}

export function createDefaultAiProvider(): AiProvider {
  return new GeminiProvider();
}
