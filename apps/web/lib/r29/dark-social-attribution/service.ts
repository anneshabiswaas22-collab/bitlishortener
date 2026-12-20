import { createHmac } from "node:crypto";

export type DarkSocialChannel =
  | "slack"
  | "whatsapp"
  | "podcast"
  | "community"
  | "competitor_comparison"
  | "direct_unknown";

export interface DarkSocialSignalInput {
  selfReportedSource?: string | null;
  copyHookMatched?: boolean;
  referrerUrl?: string | null;
  dealValueCents: number;
}

export interface DarkSocialAttributionResult {
  channelSource: DarkSocialChannel;
  confidenceScore: number;
  attributedCents: number;
  attributionMethod: "cookie_less_survey_plus_copy_hook";
  matchedSignals: string[];
  copyHookMatched: boolean;
}

export interface DarkSocialFingerprintInput {
  tenantId: string;
  sessionSeed: string;
  signingSecret: string;
}

const CHANNEL_PATTERNS: ReadonlyArray<{
  channel: Exclude<DarkSocialChannel, "direct_unknown">;
  pattern: RegExp;
}> = [
  {
    channel: "slack",
    pattern: /\b(slack|slack\.com|slack\s+community|slack\s+channel)\b/i,
  },
  {
    channel: "whatsapp",
    pattern: /\b(whatsapp|wa\.me|chat\.whatsapp\.com|whats\s*app)\b/i,
  },
  {
    channel: "podcast",
    pattern:
      /\b(podcast|podcasts|spotify|apple\s+podcasts|overcast|pocket\s*casts|episode)\b/i,
  },
  {
    channel: "competitor_comparison",
    pattern:
      /\b(bitly|rebrandly|dub\.co|dub|short\.io|tinyurl|g2|capterra|trustradius|alternative|competitor|vs\.?|comparison|switch(?:ed|ing)?\s+from)\b/i,
  },
  {
    channel: "community",
    pattern:
      /\b(community|discord|reddit|hacker\s*news|news\.ycombinator|indie\s*hackers|forum|newsletter|linkedin\s+group|telegram|group\s+chat)\b/i,
  },
];

function detectChannel(
  value: string | null | undefined,
): Exclude<DarkSocialChannel, "direct_unknown"> | null {
  if (!value) return null;
  const normalized = value.trim();
  if (!normalized) return null;

  for (const entry of CHANNEL_PATTERNS) {
    if (entry.pattern.test(normalized)) {
      return entry.channel;
    }
  }
  return null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundToTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

export function classifyDarkSocialSignal(
  input: DarkSocialSignalInput,
): DarkSocialAttributionResult {
  const safeDealValueCents = Number.isFinite(input.dealValueCents)
    ? Math.max(0, Math.round(input.dealValueCents))
    : 0;
  const copyHookMatched = Boolean(input.copyHookMatched);

  const surveyChannel = detectChannel(input.selfReportedSource);
  const referrerChannel = detectChannel(input.referrerUrl);

  const matchedSignals: string[] = [];
  if (surveyChannel) matchedSignals.push("self_reported_survey");
  if (copyHookMatched) matchedSignals.push("short_link_copy_hook");
  if (referrerChannel) matchedSignals.push("referrer_hint");

  let channelSource: DarkSocialChannel = "direct_unknown";
  if (surveyChannel) {
    channelSource = surveyChannel;
  } else if (referrerChannel) {
    channelSource = referrerChannel;
  }

  let confidence = 0.15;
  if (surveyChannel || referrerChannel) {
    confidence = 0;
    if (surveyChannel) confidence += 0.55;
    if (copyHookMatched) confidence += 0.25;
    if (referrerChannel) confidence += 0.15;
    if (surveyChannel && referrerChannel && surveyChannel === referrerChannel) {
      confidence += 0.05;
    }
  } else if (copyHookMatched) {
    confidence = 0.35;
  }

  const confidenceScore = roundToTwoDecimals(clamp(confidence, 0, 1));
  const attributedCents = Math.round(safeDealValueCents * confidenceScore);

  return {
    channelSource,
    confidenceScore,
    attributedCents,
    attributionMethod: "cookie_less_survey_plus_copy_hook",
    matchedSignals,
    copyHookMatched,
  };
}

export function hashDarkSocialFingerprint(
  input: DarkSocialFingerprintInput,
): string {
  const tenantId = input.tenantId.trim();
  const sessionSeed = input.sessionSeed.trim();
  const signingSecret = input.signingSecret.trim();

  if (!tenantId) {
    throw new Error("tenantId is required for dark-social fingerprinting.");
  }
  if (!sessionSeed) {
    throw new Error("sessionSeed is required for dark-social fingerprinting.");
  }
  if (!signingSecret) {
    throw new Error(
      "signingSecret is required for dark-social fingerprinting.",
    );
  }

  return createHmac("sha256", signingSecret)
    .update(`${tenantId}:${sessionSeed}`, "utf8")
    .digest("hex");
}
