import { AppError } from "./appError";

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_BASE64_LENGTH = Math.ceil((MAX_AVATAR_BYTES * 4) / 3) + 4;
const MAX_AVATAR_URL_LENGTH = 500;
const IMGBB_UPLOAD_TIMEOUT_MS = 15_000;
const IMGBB_UPLOAD_ENDPOINT = "https://api.imgbb.com/1/upload";

export type AllowedAvatarMimeType = "image/jpeg" | "image/png" | "image/webp";

const ALLOWED_AVATAR_MIME_TYPES: ReadonlySet<string> = new Set<AllowedAvatarMimeType>([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const EXTENSION_BY_MIME: Readonly<Record<AllowedAvatarMimeType, string>> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

const STRICT_BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

export interface ValidatedAvatarPayload {
  buffer: Buffer;
  mimeType: AllowedAvatarMimeType;
  fileName: string;
}

interface ImgBBApiResponse {
  success?: boolean;
  data?: {
    url?: string;
    display_url?: string;
  };
}

export interface UploadAvatarToImgBBOptions {
  apiKey: string;
  payload: ValidatedAvatarPayload;
  fetchImpl?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
}

/**
 * Identifies JPEG, PNG, or WebP solely from binary magic bytes.
 * Returns null for SVG, HTML, executables, GIF, PDF, or any other format.
 */
export function detectImageMimeFromMagicBytes(
  buffer: Buffer,
): AllowedAvatarMimeType | null {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

function sanitizeAvatarFileName(
  rawFileName: unknown,
  mimeType: AllowedAvatarMimeType,
): string {
  if (typeof rawFileName !== "string") {
    return `avatar${EXTENSION_BY_MIME[mimeType]}`;
  }
  const base = rawFileName
    .trim()
    .replace(/^.*[\\/]/, "")
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 64);

  const safeStem = base.length > 0 ? base : "avatar";
  return `${safeStem}${EXTENSION_BY_MIME[mimeType]}`;
}

/**
 * Strictly validates an avatar upload request payload ({ imageBase64, mimeType, fileName }).
 * Ignores any extra client-supplied identifiers (e.g., userId).
 */
export function validateAvatarUploadInput(body: unknown): ValidatedAvatarPayload {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError("Invalid request body.", 400, "VALIDATION_ERROR");
  }

  const record = body as Record<string, unknown>;
  const rawBase64 = record["imageBase64"];
  const rawMimeType = record["mimeType"];

  if (typeof rawBase64 !== "string") {
    throw new AppError("imageBase64 is required.", 400, "VALIDATION_ERROR");
  }

  const trimmedBase64 = rawBase64.trim();
  if (trimmedBase64.length === 0) {
    throw new AppError("Image payload cannot be empty.", 400, "EMPTY_IMAGE");
  }

  if (trimmedBase64.length > MAX_BASE64_LENGTH) {
    throw new AppError(
      "Image size exceeds the 2 MB limit.",
      413,
      "IMAGE_TOO_LARGE",
    );
  }

  if (
    trimmedBase64.length % 4 !== 0 ||
    !STRICT_BASE64_PATTERN.test(trimmedBase64)
  ) {
    throw new AppError("Invalid Base64 image data.", 400, "INVALID_BASE64");
  }

  if (typeof rawMimeType !== "string") {
    throw new AppError("mimeType is required.", 400, "VALIDATION_ERROR");
  }

  const normalizedMime = rawMimeType.trim().toLowerCase();
  if (!ALLOWED_AVATAR_MIME_TYPES.has(normalizedMime)) {
    throw new AppError(
      "Only JPEG, PNG, and WebP images are allowed.",
      400,
      "INVALID_IMAGE_FORMAT",
    );
  }

  const buffer = Buffer.from(trimmedBase64, "base64");
  if (buffer.length === 0) {
    throw new AppError("Image payload cannot be empty.", 400, "EMPTY_IMAGE");
  }

  if (buffer.toString("base64") !== trimmedBase64) {
    throw new AppError("Invalid Base64 image data.", 400, "INVALID_BASE64");
  }

  if (buffer.length > MAX_AVATAR_BYTES) {
    throw new AppError(
      "Image size exceeds the 2 MB limit.",
      413,
      "IMAGE_TOO_LARGE",
    );
  }

  const detectedMime = detectImageMimeFromMagicBytes(buffer);
  if (detectedMime === null) {
    throw new AppError(
      "Uploaded file is not a valid JPEG, PNG, or WebP image.",
      400,
      "INVALID_IMAGE_FORMAT",
    );
  }

  if (detectedMime !== normalizedMime) {
    throw new AppError(
      "Declared image MIME type does not match the file contents.",
      400,
      "IMAGE_MIME_MISMATCH",
    );
  }

  return {
    buffer,
    mimeType: detectedMime,
    fileName: sanitizeAvatarFileName(record["fileName"], detectedMime),
  };
}

/**
 * Ensures the hosted URL returned by ImgBB is strictly HTTPS, has no embedded
 * credentials, and fits within the backend's 500-character limit.
 */
export function validateHostedAvatarUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== "string") {
    throw new AppError(
      "Image upload service returned an invalid image URL.",
      502,
      "IMAGE_UPLOAD_INVALID_URL",
    );
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_AVATAR_URL_LENGTH) {
    throw new AppError(
      "Image upload service returned an invalid image URL.",
      502,
      "IMAGE_UPLOAD_INVALID_URL",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError(
      "Image upload service returned an invalid image URL.",
      502,
      "IMAGE_UPLOAD_INVALID_URL",
    );
  }

  if (parsed.protocol !== "https:") {
    throw new AppError(
      "Image upload service must return an HTTPS image URL.",
      502,
      "IMAGE_UPLOAD_INVALID_URL",
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new AppError(
      "Image upload service returned a URL with embedded credentials.",
      502,
      "IMAGE_UPLOAD_INVALID_URL",
    );
  }

  return parsed.toString();
}

/**
 * Uploads a validated image buffer to ImgBB using server-side FormData and a
 * bounded timeout. Never logs or returns the API key or raw upstream errors.
 */
export async function uploadAvatarToImgBB(
  options: UploadAvatarToImgBBOptions,
): Promise<string> {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? IMGBB_UPLOAD_TIMEOUT_MS;
  const formData = new FormData();
  formData.append("key", options.apiKey);
  const blob = new Blob([new Uint8Array(options.payload.buffer)], {
    type: options.payload.mimeType,
  });
  formData.append("image", blob, options.payload.fileName);

  let response: Response;
  try {
    response = await fetchFn(IMGBB_UPLOAD_ENDPOINT, {
      method: "POST",
      body: formData,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    if (isTimeout) {
      throw new AppError(
        "Image upload timed out. Please try again.",
        504,
        "IMAGE_UPLOAD_TIMEOUT",
      );
    }
    throw new AppError(
      "Unable to reach the image upload service. Please try again.",
      502,
      "IMAGE_UPLOAD_FAILED",
    );
  }

  if (!response.ok) {
    throw new AppError(
      "Image upload service could not process this image.",
      502,
      "IMAGE_UPLOAD_FAILED",
    );
  }

  let body: ImgBBApiResponse;
  try {
    body = (await response.json()) as ImgBBApiResponse;
  } catch {
    throw new AppError(
      "Image upload service returned an unreadable response.",
      502,
      "IMAGE_UPLOAD_FAILED",
    );
  }

  if (!body || body.success !== true) {
    throw new AppError(
      "Image upload service could not process this image.",
      502,
      "IMAGE_UPLOAD_FAILED",
    );
  }

  const hostedUrl = body.data?.url ?? body.data?.display_url;
  return validateHostedAvatarUrl(hostedUrl);
}
