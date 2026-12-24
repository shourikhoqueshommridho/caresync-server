import { CONSULTATION_MODES, type ConsultationMode } from "../types/booking";
import { AppError } from "./appError";

export const CONSULTATION_PRICING_CURRENCY = "BDT" as const;

export const CONSULTATION_MODE_FEE_MINOR_UNITS: Readonly<Record<ConsultationMode, number>> = {
  video: 50_000,
  "in-person": 100_000,
};

export interface CalculatedConsultationPricing {
  fee: number;
  feeMinorUnits: number;
  currency: typeof CONSULTATION_PRICING_CURRENCY;
  consultationModes: ConsultationMode[];
}

function isConsultationMode(value: string): value is ConsultationMode {
  return (CONSULTATION_MODES as readonly string[]).includes(value);
}

/**
 * Deduplicates and canonically orders consultation modes (`video`, then `in-person`).
 * Rejects empty arrays and unsupported mode values.
 */
export function normalizeConsultationModes(modes: readonly string[]): ConsultationMode[] {
  if (!Array.isArray(modes) || modes.length === 0) {
    throw new AppError(
      `Select at least one consultation mode (${CONSULTATION_MODES.join(", ")}).`,
      400,
      "VALIDATION_ERROR",
    );
  }

  const selected = new Set<ConsultationMode>();
  for (const mode of modes) {
    if (typeof mode !== "string" || !isConsultationMode(mode)) {
      throw new AppError(
        `Invalid consultation mode "${String(mode)}". Allowed values: ${CONSULTATION_MODES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    selected.add(mode);
  }

  return CONSULTATION_MODES.filter((mode) => selected.has(mode));
}

/**
 * Authoritative server-side mode-based consultation fee calculation (BDT):
 * - Video only: 500 BDT (50,000 minor units)
 * - In-Person only: 1,000 BDT (100,000 minor units)
 * - Both Video & In-Person: 1,500 BDT (150,000 minor units)
 */
export function calculateConsultationFeeFromModes(
  modes: readonly string[],
): CalculatedConsultationPricing {
  const consultationModes = normalizeConsultationModes(modes);
  const feeMinorUnits = consultationModes.reduce(
    (sum, mode) => sum + CONSULTATION_MODE_FEE_MINOR_UNITS[mode],
    0,
  );

  return {
    fee: feeMinorUnits / 100,
    feeMinorUnits,
    currency: CONSULTATION_PRICING_CURRENCY,
    consultationModes,
  };
}
