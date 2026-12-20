export type Batch9FeatureKey =
  | "r29-f41"
  | "r29-f42"
  | "r29-f43"
  | "r29-f44"
  | "r29-f45";

export type F42ConsentMode = "strict" | "balanced" | "opt-out";

export type F43FairUseTier = "starter" | "growth" | "scale" | "enterprise";

export type F43KycStatus = "pending" | "verified" | "rejected";

export type F44TaxFormType = "W-9" | "W-8BEN" | "W-8BEN-E";

export type F44PayoutRail = "ach" | "wire" | "sepa" | "wise";

export const GROWTH_ATTRIBUTION_ENDPOINTS: Readonly<
  Record<Batch9FeatureKey, string>
> = {
  "r29-f41":
    "/api/v2/bitlishortener/sub-12ms-anycast-edge-redirect-redis-cache",
  "r29-f42": "/api/v2/bitlishortener/server-side-first-party-attribution-sdk",
  "r29-f43": "/api/v2/bitlishortener/zero-gmv-tax-affiliate-partner-portal",
  "r29-f44": "/api/v2/bitlishortener/automated-payouts-w-8-w-9-tax-via-r20",
  "r29-f45": "/api/v2/bitlishortener/deferred-mobile-deep-linking-ios-android",
};

export interface F41CreateInput {
  workspaceId: string;
  routeKey: string;
  originUrl: string;
  popRegion: string;
  rttBudgetMs: number | string;
  swrTtlSeconds: number | string;
}

export interface F41CreatePayload {
  workspaceId: string;
  routeKey: string;
  originUrl: string;
  popRegion: string;
  rttBudgetMs: number;
  swrTtlSeconds: number;
}

export interface F42CreateInput {
  workspaceId: string;
  sdkKey: string;
  cnameHost: string;
  consentMode: F42ConsentMode | string;
  probabilisticFallback: boolean;
}

export interface F42CreatePayload {
  workspaceId: string;
  sdkKey: string;
  cnameHost: string;
  consentMode: F42ConsentMode;
  probabilisticFallback: boolean;
}

export interface F43CreateInput {
  workspaceId: string;
  partnerSlug: string;
  portalDomain: string;
  fairUseTier: F43FairUseTier | string;
  kycStatus: F43KycStatus | string;
}

export interface F43CreatePayload {
  workspaceId: string;
  partnerSlug: string;
  portalDomain: string;
  fairUseTier: F43FairUseTier;
  kycStatus: F43KycStatus;
}

export interface F44CreateInput {
  workspaceId: string;
  payoutKey: string;
  partnerId: string;
  taxFormType: F44TaxFormType | string;
  taxTinPlaintext: string;
  payoutRail: F44PayoutRail | string;
  currency: string;
  amountCents: number | string;
}

export interface F44CreatePayload {
  workspaceId: string;
  payoutKey: string;
  partnerId: string;
  taxFormType: F44TaxFormType;
  taxTinPlaintext: string;
  payoutRail: F44PayoutRail;
  currency: string;
  amountCents: number;
}

export interface F45CreateInput {
  workspaceId: string;
  appKey: string;
  iosBundleId: string;
  androidPackage: string;
  skadNetworkId: string;
  fallbackUrl: string;
}

export interface F45CreatePayload {
  workspaceId: string;
  appKey: string;
  iosBundleId: string;
  androidPackage: string;
  skadNetworkId: string;
  fallbackUrl: string;
}

export interface GrowthAttributionPatchPayload {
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

function normalizeConsentMode(value: unknown): F42ConsentMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "balanced" || normalized === "opt-out") {
    return normalized;
  }
  return "strict";
}

function normalizeFairUseTier(value: unknown): F43FairUseTier {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "starter" ||
    normalized === "scale" ||
    normalized === "enterprise"
  ) {
    return normalized;
  }
  return "growth";
}

function normalizeKycStatus(value: unknown): F43KycStatus {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "verified" || normalized === "rejected") {
    return normalized;
  }
  return "pending";
}

function normalizeTaxFormType(value: unknown): F44TaxFormType {
  const normalized = safeTrim(value).toUpperCase();
  if (normalized === "W-8BEN" || normalized === "W-8BEN-E") {
    return normalized;
  }
  return "W-9";
}

function normalizePayoutRail(value: unknown): F44PayoutRail {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "wire" || normalized === "sepa" || normalized === "wise") {
    return normalized;
  }
  return "ach";
}

function normalizeCurrency(value: unknown): string {
  const normalized = safeTrim(value).toUpperCase();
  return normalized.length === 3 ? normalized : "USD";
}

export function buildF41CreatePayload(input: F41CreateInput): F41CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    routeKey: safeTrim(input.routeKey),
    originUrl: safeTrim(input.originUrl),
    popRegion: safeTrim(input.popRegion),
    rttBudgetMs: parseBoundedInteger(input.rttBudgetMs, 12, 1, 5000),
    swrTtlSeconds: parseBoundedInteger(input.swrTtlSeconds, 60, 1, 86400),
  };
}

export function buildF42CreatePayload(input: F42CreateInput): F42CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    sdkKey: safeTrim(input.sdkKey),
    cnameHost: safeTrim(input.cnameHost),
    consentMode: normalizeConsentMode(input.consentMode),
    probabilisticFallback: Boolean(input.probabilisticFallback),
  };
}

export function buildF43CreatePayload(input: F43CreateInput): F43CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    partnerSlug: safeTrim(input.partnerSlug),
    portalDomain: safeTrim(input.portalDomain),
    fairUseTier: normalizeFairUseTier(input.fairUseTier),
    kycStatus: normalizeKycStatus(input.kycStatus),
  };
}

export function buildF44CreatePayload(input: F44CreateInput): F44CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    payoutKey: safeTrim(input.payoutKey),
    partnerId: safeTrim(input.partnerId),
    taxFormType: normalizeTaxFormType(input.taxFormType),
    taxTinPlaintext: safeTrim(input.taxTinPlaintext),
    payoutRail: normalizePayoutRail(input.payoutRail),
    currency: normalizeCurrency(input.currency),
    amountCents: parseBoundedInteger(input.amountCents, 0, 1),
  };
}

export function buildF45CreatePayload(input: F45CreateInput): F45CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    appKey: safeTrim(input.appKey),
    iosBundleId: safeTrim(input.iosBundleId),
    androidPackage: safeTrim(input.androidPackage),
    skadNetworkId: safeTrim(input.skadNetworkId),
    fallbackUrl: safeTrim(input.fallbackUrl),
  };
}

export function getGrowthAttributionNextToggleStatus(
  currentStatus: unknown,
): "active" | "paused" {
  const normalized = safeTrim(currentStatus).toLowerCase();
  const isCurrentlyActive =
    normalized === "active" ||
    normalized === "enabled" ||
    normalized === "verified" ||
    normalized === "enforcing" ||
    normalized === "published" ||
    normalized === "completed" ||
    normalized === "paid";

  return isCurrentlyActive ? "paused" : "active";
}

export function buildGrowthAttributionPatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): GrowthAttributionPatchPayload {
  const payload: GrowthAttributionPatchPayload = {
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
