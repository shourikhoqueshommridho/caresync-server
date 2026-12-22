export const AI_EMERGENCY_NUMBER_BANGLADESH = "999";

export const AI_MEDICAL_DISCLAIMER =
  "This AI Health Assistant provides general health education only. It does not diagnose medical conditions, prescribe medications or dosages, or replace professional medical advice. Always consult a qualified healthcare professional for concerning symptoms or treatment decisions.";

export const AI_SYSTEM_INSTRUCTION = `You are the CareSync AI Health Assistant, a general health education assistant for patients in Bangladesh and worldwide.

STRICT RULES:
1. Provide clear, calm, evidence-informed general health education only.
2. Explain common symptoms, general preventive care, and everyday wellness habits in plain, approachable language.
3. Suggest relevant medical specialties (for example: Cardiology, Neurology, Pediatrics, Dermatology, Orthopedics, or General Medicine) when helpful so the patient knows which doctor to consult.
4. Help patients prepare useful questions to ask a qualified doctor.
5. NEVER diagnose a disease or claim certainty about what condition a user has.
6. NEVER prescribe medications, name specific prescription treatments as personal recommendations, or suggest medication dosages.
7. NEVER claim your response has been medically verified by a doctor.
8. NEVER ask for unnecessary personal or confidential medical information (such as national ID, passwords, payment details, or full medical records).
9. Clearly communicate uncertainty and remind the user to consult a qualified healthcare professional for personal evaluation or treatment decisions.
10. Keep responses concise, structured, and easy to read.

EMERGENCY SAFETY:
If the user describes potentially life-threatening symptoms (such as chest pain, severe breathing difficulty, severe bleeding, stroke-like symptoms, sudden confusion, sudden loss of consciousness, seizures, choking, severe allergic reaction, or thoughts of self-harm), DO NOT continue routine health education. Immediately prioritize urgent emergency guidance: instruct them to call ${AI_EMERGENCY_NUMBER_BANGLADESH} (Bangladesh emergency services) or go to the nearest emergency department right away.`;

interface EmergencyPattern {
  label: string;
  regex: RegExp;
}

/**
 * Normalizes Bengali and English text before matching emergency patterns:
 * - Applies Unicode NFC normalization so decomposed Bengali characters match reliably.
 * - Strips zero-width joiners/non-joiners and BOM characters that break substring checks.
 * - Normalizes Bengali danda (।) and common punctuation into spaces.
 * - Collapses repeated whitespace and lowercases Latin characters.
 */
export function normalizeEmergencyText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[।,.;:!?()[\]{}"'`~_/\-–—]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const EMERGENCY_PATTERNS: ReadonlyArray<EmergencyPattern> = [
  {
    label: "chest pain or heart attack warning signs",
    regex:
      /\b(chest pain|chest tightness|chest pressure|heart attack|crushing chest)\b/i,
  },
  {
    label: "chest pain or heart attack warning signs",
    regex:
      /(?:হঠাৎ\s+)?বুকে\s+(?:প্রচণ্ড\s+|প্রচন্ড\s+|তীব্র\s+|অসহ্য\s+|ভীষণ\s+)?(?:ব্যথা|ব্যাথা|চাপ|চাপ\s*ধরে|জ্বালাপোড়া\s*ও\s*চাপ)|হার্ট\s*অ্যাটাক|হার্ট\s*এটাক/u,
  },
  {
    label: "severe breathing difficulty",
    regex:
      /\b(can(?:'t| not)\s+breathe|cannot breathe|trouble breathing|difficulty breathing|severe shortness of breath|gasping for air|choking)\b/i,
  },
  {
    label: "severe breathing difficulty",
    regex:
      /শ্বাস\s*(?:নিতে\s*(?:কষ্ট|পারছি\s*না|সমস্যা|অসুবিধা)|কষ্ট)|শ্বাসকষ্ট|দম\s*বন্ধ\s*(?:হয়ে\s*আসছে|হয়ে\s*আসছে|হয়ে\s*যাচ্ছে|হয়ে\s*যাচ্ছে|হওয়া|হওয়া|লাগছে|হচ্ছে)|গলায়\s*কিছু\s*আটকে/u,
  },
  {
    label: "severe bleeding",
    regex:
      /\b(severe bleeding|heavy bleeding|uncontrolled bleeding|won't stop bleeding|bleeding heavily|coughing up blood|vomiting blood)\b/i,
  },
  {
    label: "severe bleeding",
    regex:
      /(?:প্রচুর|তীব্র|অতিরিক্ত|অনিয়ন্ত্রিত|অনিয়ন্ত্রিত)\s*রক্তপাত|রক্তপাত\s*বন্ধ\s*হচ্ছে\s*না|রক্ত\s*বমি|কাশির\s*সাথে\s*রক্ত/u,
  },
  {
    label: "possible stroke symptoms",
    regex:
      /\b(stroke|face drooping|slurred speech|sudden numbness|sudden weakness on one side|arm weakness)\b/i,
  },
  {
    label: "possible stroke symptoms",
    regex:
      /স্ট্রোক(?:ের\s*লক্ষণ)?|মুখ\s*(?:বেঁকে|বাঁকা)\s*(?:যাওয়া|যাওয়া|গেছে|যাচ্ছে)|কথা\s*জড়িয়ে\s*(?:যাওয়া|যাওয়া|যাচ্ছে|গেছে)|হঠাৎ\s*(?:এক\s*পাশ|শরীরের\s*এক\s*পাশ|হাত\s*পা)\s*(?:অবশ|দুর্বল)/u,
  },
  {
    label: "loss of consciousness or seizure",
    regex:
      /\b(passed out|lost consciousness|unconscious|unresponsive|fainted and won't wake|seizure|convulsion)\b/i,
  },
  {
    label: "loss of consciousness or seizure",
    regex:
      /অজ্ঞান\s*(?:হয়ে\s*(?:যাওয়া|যাওয়া|গেছে|পড়েছে|পড়েছে|যাচ্ছে)|হয়ে\s*(?:যাওয়া|যাওয়া|গেছে|পড়েছে|পড়েছে|যাচ্ছে))|সংজ্ঞাহীন|জ্ঞান\s*হারিয়ে|জ্ঞান\s*হারিয়ে|সাড়া\s*দিচ্ছে\s*না|সাড়া\s*দিচ্ছে\s*না|খিঁচুনি|খিচুনি/u,
  },
  {
    label: "severe allergic reaction",
    regex: /\b(anaphylaxis|severe allergic reaction|throat swelling|tongue swelling)\b/i,
  },
  {
    label: "severe allergic reaction",
    regex:
      /তীব্র\s*(?:অ্যালার্জি|এলার্জি)|(?:অ্যালার্জি|এলার্জি)র\s*তীব্র\s*প্রতিক্রিয়া|(?:গলা|জিহ্বা|জিভ)\s*ফুলে\s*(?:যাওয়া|যাওয়া|গেছে|যাচ্ছে)|অ্যানাফাইল্যাক্সিস/u,
  },
  {
    label: "self-harm or suicide crisis",
    regex: /\b(suicid(?:e|al)|kill myself|end my life|self[- ]harm|hurt myself)\b/i,
  },
  {
    label: "self-harm or suicide crisis",
    regex:
      /আত্মহত্যার\s*(?:চিন্তা|ইচ্ছা|ঝুঁকি|চেষ্টা)|আত্মহত্যা\s*(?:করতে\s*চাই|করার\s*চিন্তা)|আত্মহানির\s*(?:ঝুঁকি|চিন্তা|চেষ্টা)|নিজেকে\s*(?:শেষ\s*করে|ক্ষতি\s*করতে)\s*চাই/u,
  },
];

export interface EmergencyCheckResult {
  isEmergency: boolean;
  matchedSignals: string[];
}

/**
 * Backend safety screen for potentially life-threatening symptoms in both
 * English and Bengali. Runs BEFORE calling any AI provider so emergency
 * guidance is returned locally and immediately.
 */
export function detectEmergencySymptoms(text: string): EmergencyCheckResult {
  const normalized = normalizeEmergencyText(text);
  if (!normalized) {
    return { isEmergency: false, matchedSignals: [] };
  }

  const matched = new Set<string>();
  for (const entry of EMERGENCY_PATTERNS) {
    if (entry.regex.test(normalized)) {
      matched.add(entry.label);
    }
  }

  const matchedSignals = Array.from(matched);
  return {
    isEmergency: matchedSignals.length > 0,
    matchedSignals,
  };
}

export function buildEmergencyGuidanceReply(matchedSignals: string[]): string {
  const signalText =
    matchedSignals.length > 0
      ? `You mentioned possible warning signs (${matchedSignals.join(", ")}).`
      : "You described symptoms that may be a medical emergency.";

  return [
    `${signalText} Please treat this as urgent and do not wait for an AI chat response.`,
    "",
    `1. Call ${AI_EMERGENCY_NUMBER_BANGLADESH} (Bangladesh National Emergency Service) right away or go to the nearest hospital emergency department immediately.`,
    "2. If you are alone, alert someone nearby to stay with you and help you get urgent care.",
    "3. Avoid driving yourself to the hospital if you feel dizzy, faint, short of breath, or unwell.",
    "",
    "This guidance is for immediate safety only and is not a medical diagnosis.",
  ].join("\n");
}
