export type Batch10FeatureKey =
  | "r29-f46"
  | "r29-f47"
  | "r29-f48"
  | "r29-f49"
  | "r29-f50";

export type F46SensitivityMode = "strict" | "balanced" | "monitor";

export type F46ChallengeAction = "block" | "challenge" | "flag";

export type F47AttributionModel = "linear" | "time_decay" | "shapley";

export type F48CrmProvider = "hubspot" | "salesforce" | "pipedrive";

export type F48DealStage =
  | "registered"
  | "qualified"
  | "negotiation"
  | "closed_won"
  | "closed_lost";

export type F49VectorFormat = "svg" | "pdf" | "eps";

export type F49ErrorCorrection = "L" | "M" | "Q" | "H";

export type F50DeviceOs =
  | "any"
  | "ios"
  | "android"
  | "macos"
  | "windows"
  | "linux";

export const ATTRIBUTION_ROUTING_ENDPOINTS: Readonly<
  Record<Batch10FeatureKey, string>
> = {
  "r29-f46":
    "/api/v2/bitlishortener/real-time-click-fraud-self-referral-shield",
  "r29-f47":
    "/api/v2/bitlishortener/multi-touch-attribution-linear-time-decay-shapley",
  "r29-f48":
    "/api/v2/bitlishortener/b2b-partner-deal-registration-r26-crm-sync",
  "r29-f49": "/api/v2/bitlishortener/unlimited-dynamic-vector-qr-print-studio",
  "r29-f50": "/api/v2/bitlishortener/smart-geo-device-os-time-window-routing",
};

export interface F46CreateInput {
  workspaceId: string;
  policyKey: string;
  sensitivityMode: F46SensitivityMode | string;
  blockSelfReferrals: boolean;
  maxClickVelocityPerMinute: number | string;
  botScoreThreshold: number | string;
  challengeAction: F46ChallengeAction | string;
}

export interface F46CreatePayload {
  workspaceId: string;
  policyKey: string;
  sensitivityMode: F46SensitivityMode;
  blockSelfReferrals: boolean;
  maxClickVelocityPerMinute: number;
  botScoreThreshold: number;
  challengeAction: F46ChallengeAction;
}

export interface F47CreateInput {
  workspaceId: string;
  modelKey: string;
  attributionModel: F47AttributionModel | string;
  lookbackWindowDays: number | string;
  halfLifeDays: number | string;
  minTouchpoints: number | string;
  includeViewThrough: boolean;
}

export interface F47CreatePayload {
  workspaceId: string;
  modelKey: string;
  attributionModel: F47AttributionModel;
  lookbackWindowDays: number;
  halfLifeDays: number;
  minTouchpoints: number;
  includeViewThrough: boolean;
}

export interface F48CreateInput {
  workspaceId: string;
  dealKey: string;
  partnerId: string;
  crmProvider: F48CrmProvider | string;
  crmObjectId: string;
  dealStage: F48DealStage | string;
  currency: string;
  amountCents: number | string;
}

export interface F48CreatePayload {
  workspaceId: string;
  dealKey: string;
  partnerId: string;
  crmProvider: F48CrmProvider;
  crmObjectId: string;
  dealStage: F48DealStage;
  currency: string;
  amountCents: number;
}

export interface F49CreateInput {
  workspaceId: string;
  qrKey: string;
  destinationUrl: string;
  vectorFormat: F49VectorFormat | string;
  errorCorrection: F49ErrorCorrection | string;
  foregroundHex: string;
  backgroundHex: string;
  printDpi: number | string;
}

export interface F49CreatePayload {
  workspaceId: string;
  qrKey: string;
  destinationUrl: string;
  vectorFormat: F49VectorFormat;
  errorCorrection: F49ErrorCorrection;
  foregroundHex: string;
  backgroundHex: string;
  printDpi: number;
}

export interface F50CreateInput {
  workspaceId: string;
  ruleKey: string;
  targetUrl: string;
  geoCountries: string | ReadonlyArray<string>;
  deviceOs: F50DeviceOs | string;
  windowStartUtc: string;
  windowEndUtc: string;
  fallbackUrl: string;
  priority: number | string;
}

export interface F50CreatePayload {
  workspaceId: string;
  ruleKey: string;
  targetUrl: string;
  geoCountries: string[];
  deviceOs: F50DeviceOs;
  windowStartUtc: string;
  windowEndUtc: string;
  fallbackUrl: string;
  priority: number;
}

export interface AttributionRoutingPatchPayload {
  id: string;
  expectedVersion: number;
  status: "active" | "paused";
  workspaceId?: string;
}

function safeTrim(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseBoundedInteger(
  value: number | string,
  fallback: number,
  minimum: number,
  maximum?: number,
): number {
  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  const rounded = Math.trunc(numeric);
  if (rounded < minimum) {
    return minimum;
  }
  if (maximum !== undefined && rounded > maximum) {
    return maximum;
  }
  return rounded;
}

function normalizeSensitivityMode(value: unknown): F46SensitivityMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "strict" || normalized === "monitor") {
    return normalized;
  }
  return "balanced";
}

function normalizeChallengeAction(value: unknown): F46ChallengeAction {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "block" || normalized === "flag") {
    return normalized;
  }
  return "challenge";
}

function normalizeAttributionModel(value: unknown): F47AttributionModel {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "time_decay" || normalized === "shapley") {
    return normalized;
  }
  return "linear";
}

function normalizeCrmProvider(value: unknown): F48CrmProvider {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "salesforce" || normalized === "pipedrive") {
    return normalized;
  }
  return "hubspot";
}

function normalizeDealStage(value: unknown): F48DealStage {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "qualified" ||
    normalized === "negotiation" ||
    normalized === "closed_won" ||
    normalized === "closed_lost"
  ) {
    return normalized;
  }
  return "registered";
}

function normalizeVectorFormat(value: unknown): F49VectorFormat {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "pdf" || normalized === "eps") {
    return normalized;
  }
  return "svg";
}

function normalizeErrorCorrection(value: unknown): F49ErrorCorrection {
  const normalized = safeTrim(value).toUpperCase();
  if (normalized === "L" || normalized === "Q" || normalized === "H") {
    return normalized;
  }
  return "M";
}

function normalizeHexColor(value: unknown, fallback: string): string {
  const trimmed = safeTrim(value);
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toUpperCase() : fallback;
}

function normalizeDeviceOs(value: unknown): F50DeviceOs {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "ios" ||
    normalized === "android" ||
    normalized === "macos" ||
    normalized === "windows" ||
    normalized === "linux"
  ) {
    return normalized;
  }
  return "any";
}

function normalizeCurrency(value: unknown): string {
  const normalized = safeTrim(value).toUpperCase();
  return normalized.length === 3 ? normalized : "USD";
}

function normalizeGeoCountries(
  value: string | ReadonlyArray<string>,
): string[] {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const code = safeTrim(rawList[i]).toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && !seen.has(code)) {
      seen.add(code);
      result.push(code);
    }
  }
  return result;
}

export function buildF46CreatePayload(input: F46CreateInput): F46CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    policyKey: safeTrim(input.policyKey),
    sensitivityMode: normalizeSensitivityMode(input.sensitivityMode),
    blockSelfReferrals: Boolean(input.blockSelfReferrals),
    maxClickVelocityPerMinute: parseBoundedInteger(
      input.maxClickVelocityPerMinute,
      120,
      1,
      100000,
    ),
    botScoreThreshold: parseBoundedInteger(input.botScoreThreshold, 75, 1, 100),
    challengeAction: normalizeChallengeAction(input.challengeAction),
  };
}

export function buildF47CreatePayload(input: F47CreateInput): F47CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    modelKey: safeTrim(input.modelKey),
    attributionModel: normalizeAttributionModel(input.attributionModel),
    lookbackWindowDays: parseBoundedInteger(
      input.lookbackWindowDays,
      30,
      1,
      365,
    ),
    halfLifeDays: parseBoundedInteger(input.halfLifeDays, 7, 1, 180),
    minTouchpoints: parseBoundedInteger(input.minTouchpoints, 1, 1, 50),
    includeViewThrough: Boolean(input.includeViewThrough),
  };
}

export function buildF48CreatePayload(input: F48CreateInput): F48CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    dealKey: safeTrim(input.dealKey),
    partnerId: safeTrim(input.partnerId),
    crmProvider: normalizeCrmProvider(input.crmProvider),
    crmObjectId: safeTrim(input.crmObjectId),
    dealStage: normalizeDealStage(input.dealStage),
    currency: normalizeCurrency(input.currency),
    amountCents: parseBoundedInteger(input.amountCents, 0, 1),
  };
}

export function buildF49CreatePayload(input: F49CreateInput): F49CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    qrKey: safeTrim(input.qrKey),
    destinationUrl: safeTrim(input.destinationUrl),
    vectorFormat: normalizeVectorFormat(input.vectorFormat),
    errorCorrection: normalizeErrorCorrection(input.errorCorrection),
    foregroundHex: normalizeHexColor(input.foregroundHex, "#111827"),
    backgroundHex: normalizeHexColor(input.backgroundHex, "#FFFFFF"),
    printDpi: parseBoundedInteger(input.printDpi, 300, 72, 2400),
  };
}

export function buildF50CreatePayload(input: F50CreateInput): F50CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    ruleKey: safeTrim(input.ruleKey),
    targetUrl: safeTrim(input.targetUrl),
    geoCountries: normalizeGeoCountries(input.geoCountries),
    deviceOs: normalizeDeviceOs(input.deviceOs),
    windowStartUtc: safeTrim(input.windowStartUtc),
    windowEndUtc: safeTrim(input.windowEndUtc),
    fallbackUrl: safeTrim(input.fallbackUrl),
    priority: parseBoundedInteger(input.priority, 100, 1, 10000),
  };
}

export function getAttributionRoutingNextToggleStatus(
  currentStatus: unknown,
): "active" | "paused" {
  const normalized = safeTrim(currentStatus).toLowerCase();
  const isCurrentlyActive =
    normalized === "active" ||
    normalized === "enabled" ||
    normalized === "verified" ||
    normalized === "enforcing" ||
    normalized === "published" ||
    normalized === "synced" ||
    normalized === "live";

  return isCurrentlyActive ? "paused" : "active";
}

export function buildAttributionRoutingPatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): AttributionRoutingPatchPayload {
  const payload: AttributionRoutingPatchPayload = {
    id: safeTrim(id),
    expectedVersion,
    status,
  };
  const trimmedWorkspaceId = safeTrim(workspaceId);
  if (trimmedWorkspaceId.length > 0) {
    payload.workspaceId = trimmedWorkspaceId;
  }
  return payload;
}
