export type Batch11FeatureKey =
  | "r29-f51"
  | "r29-f52"
  | "r29-f53"
  | "r29-f54"
  | "r29-f55";

export type F51AllocationMode = "weighted" | "bandit" | "sticky_cookie";

export type F52Processor = "stripe" | "paddle" | "razorpay";

export type F53CommissionType = "percentage" | "flat_cents";

export type F54AdPlatform = "meta" | "google" | "tiktok";

export type F54EventName =
  | "purchase"
  | "lead"
  | "signup"
  | "add_to_cart"
  | "checkout_started";

export type F55ThemePreset = "minimal" | "editorial" | "bold" | "dark";

export const CONVERSION_COMMERCE_ENDPOINTS: Readonly<
  Record<Batch11FeatureKey, string>
> = {
  "r29-f51":
    "/api/v2/bitlishortener/edge-a-b-split-testing-links-integrated-w-r16",
  "r29-f52":
    "/api/v2/bitlishortener/multi-processor-revenue-webhooks-stripe-paddle-razorpay",
  "r29-f53": "/api/v2/bitlishortener/creator-influencer-promo-code-attribution",
  "r29-f54":
    "/api/v2/bitlishortener/automated-conversion-api-meta-google-tiktok-capi",
  "r29-f55":
    "/api/v2/bitlishortener/custom-branded-link-in-bio-partner-microsites",
};

export interface F51CreateInput {
  workspaceId: string;
  experimentKey: string;
  shortLinkSlug: string;
  controlUrl: string;
  variantUrl: string;
  trafficSplitPct: number | string;
  allocationMode: F51AllocationMode | string;
  minSampleSize: number | string;
}

export interface F51CreatePayload {
  workspaceId: string;
  experimentKey: string;
  shortLinkSlug: string;
  controlUrl: string;
  variantUrl: string;
  trafficSplitPct: number;
  allocationMode: F51AllocationMode;
  minSampleSize: number;
}

export interface F52CreateInput {
  workspaceId: string;
  webhookKey: string;
  processor: F52Processor | string;
  signingSecretRef: string;
  eventTypes: string | ReadonlyArray<string>;
  currency: string;
  retryLimit: number | string;
  idempotentWindowSeconds: number | string;
}

export interface F52CreatePayload {
  workspaceId: string;
  webhookKey: string;
  processor: F52Processor;
  signingSecretRef: string;
  eventTypes: string[];
  currency: string;
  retryLimit: number;
  idempotentWindowSeconds: number;
}

export interface F53CreateInput {
  workspaceId: string;
  promoCode: string;
  creatorId: string;
  commissionType: F53CommissionType | string;
  commissionValue: number | string;
  currency: string;
  attributionWindowDays: number | string;
  maxRedemptions: number | string;
}

export interface F53CreatePayload {
  workspaceId: string;
  promoCode: string;
  creatorId: string;
  commissionType: F53CommissionType;
  commissionValue: number;
  currency: string;
  attributionWindowDays: number;
  maxRedemptions: number;
}

export interface F54CreateInput {
  workspaceId: string;
  connectionKey: string;
  adPlatform: F54AdPlatform | string;
  pixelOrTagId: string;
  eventName: F54EventName | string;
  hashPii: boolean;
  dedupeWindowMinutes: number | string;
  testEventCode: string;
}

export interface F54CreatePayload {
  workspaceId: string;
  connectionKey: string;
  adPlatform: F54AdPlatform;
  pixelOrTagId: string;
  eventName: F54EventName;
  hashPii: boolean;
  dedupeWindowMinutes: number;
  testEventCode: string;
}

export interface F55CreateInput {
  workspaceId: string;
  micrositeSlug: string;
  partnerId: string;
  customDomain: string;
  displayTitle: string;
  themePreset: F55ThemePreset | string;
  primaryHex: string;
  showDisclosureBanner: boolean;
}

export interface F55CreatePayload {
  workspaceId: string;
  micrositeSlug: string;
  partnerId: string;
  customDomain: string;
  displayTitle: string;
  themePreset: F55ThemePreset;
  primaryHex: string;
  showDisclosureBanner: boolean;
}

export interface ConversionCommercePatchPayload {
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

function normalizeAllocationMode(value: unknown): F51AllocationMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "bandit" || normalized === "sticky_cookie") {
    return normalized;
  }
  return "weighted";
}

function normalizeProcessor(value: unknown): F52Processor {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "paddle" || normalized === "razorpay") {
    return normalized;
  }
  return "stripe";
}

function normalizeEventTypes(value: string | ReadonlyArray<string>): string[] {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const eventName = safeTrim(rawList[i]);
    if (eventName.length > 0 && !seen.has(eventName)) {
      seen.add(eventName);
      result.push(eventName);
    }
  }
  return result;
}

function normalizeCommissionType(value: unknown): F53CommissionType {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "flat_cents") {
    return normalized;
  }
  return "percentage";
}

function normalizeAdPlatform(value: unknown): F54AdPlatform {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "google" || normalized === "tiktok") {
    return normalized;
  }
  return "meta";
}

function normalizeEventName(value: unknown): F54EventName {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "lead" ||
    normalized === "signup" ||
    normalized === "add_to_cart" ||
    normalized === "checkout_started"
  ) {
    return normalized;
  }
  return "purchase";
}

function normalizeThemePreset(value: unknown): F55ThemePreset {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "editorial" ||
    normalized === "bold" ||
    normalized === "dark"
  ) {
    return normalized;
  }
  return "minimal";
}

function normalizeCurrency(value: unknown): string {
  const normalized = safeTrim(value).toUpperCase();
  return normalized.length === 3 ? normalized : "USD";
}

function normalizeHexColor(value: unknown, fallback: string): string {
  const trimmed = safeTrim(value);
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toUpperCase() : fallback;
}

export function buildF51CreatePayload(input: F51CreateInput): F51CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    experimentKey: safeTrim(input.experimentKey),
    shortLinkSlug: safeTrim(input.shortLinkSlug),
    controlUrl: safeTrim(input.controlUrl),
    variantUrl: safeTrim(input.variantUrl),
    trafficSplitPct: parseBoundedInteger(input.trafficSplitPct, 50, 1, 99),
    allocationMode: normalizeAllocationMode(input.allocationMode),
    minSampleSize: parseBoundedInteger(input.minSampleSize, 500, 10, 1000000),
  };
}

export function buildF52CreatePayload(input: F52CreateInput): F52CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    webhookKey: safeTrim(input.webhookKey),
    processor: normalizeProcessor(input.processor),
    signingSecretRef: safeTrim(input.signingSecretRef),
    eventTypes: normalizeEventTypes(input.eventTypes),
    currency: normalizeCurrency(input.currency),
    retryLimit: parseBoundedInteger(input.retryLimit, 3, 0, 10),
    idempotentWindowSeconds: parseBoundedInteger(
      input.idempotentWindowSeconds,
      3600,
      60,
      86400,
    ),
  };
}

export function buildF53CreatePayload(input: F53CreateInput): F53CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    promoCode: safeTrim(input.promoCode).toUpperCase(),
    creatorId: safeTrim(input.creatorId),
    commissionType: normalizeCommissionType(input.commissionType),
    commissionValue: parseBoundedInteger(input.commissionValue, 10, 1),
    currency: normalizeCurrency(input.currency),
    attributionWindowDays: parseBoundedInteger(
      input.attributionWindowDays,
      30,
      1,
      365,
    ),
    maxRedemptions: parseBoundedInteger(input.maxRedemptions, 0, 0, 10000000),
  };
}

export function buildF54CreatePayload(input: F54CreateInput): F54CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    connectionKey: safeTrim(input.connectionKey),
    adPlatform: normalizeAdPlatform(input.adPlatform),
    pixelOrTagId: safeTrim(input.pixelOrTagId),
    eventName: normalizeEventName(input.eventName),
    hashPii: Boolean(input.hashPii),
    dedupeWindowMinutes: parseBoundedInteger(
      input.dedupeWindowMinutes,
      60,
      1,
      1440,
    ),
    testEventCode: safeTrim(input.testEventCode),
  };
}

export function buildF55CreatePayload(input: F55CreateInput): F55CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    micrositeSlug: safeTrim(input.micrositeSlug).toLowerCase(),
    partnerId: safeTrim(input.partnerId),
    customDomain: safeTrim(input.customDomain).toLowerCase(),
    displayTitle: safeTrim(input.displayTitle),
    themePreset: normalizeThemePreset(input.themePreset),
    primaryHex: normalizeHexColor(input.primaryHex, "#111827"),
    showDisclosureBanner: Boolean(input.showDisclosureBanner),
  };
}

export function getConversionCommerceNextToggleStatus(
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

export function buildConversionCommercePatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): ConversionCommercePatchPayload {
  const payload: ConversionCommercePatchPayload = {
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
