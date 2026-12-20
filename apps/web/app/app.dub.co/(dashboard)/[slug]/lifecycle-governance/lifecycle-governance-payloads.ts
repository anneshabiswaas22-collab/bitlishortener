export type Batch13FeatureKey =
  | "r29-f61"
  | "r29-f62"
  | "r29-f63"
  | "r29-f64"
  | "r29-f65";

export type F61Channel = "email" | "in_app" | "slack" | "webhook";

export type F61TriggerEvent =
  | "partner_approved"
  | "first_click_missing"
  | "milestone_reached"
  | "dormant_30d";

export type F62CheckCadence = "hourly" | "every_6h" | "daily";

export type F62FallbackMode = "redirect_302" | "redirect_301" | "interstitial";

export type F63EnforcementMode = "auto_clean" | "block" | "warn";

export type F63CasePolicy = "lowercase" | "preserve" | "snake_case";

export type F64AssetChannel =
  | "social"
  | "email"
  | "blog"
  | "paid_ads"
  | "video";

export type F64VisibilityScope =
  | "all_partners"
  | "approved_tier"
  | "invite_only";

export type F65GeoMode = "allow_list" | "deny_list" | "disabled";

export type F65AccessScope =
  | "password_and_geo"
  | "password_only"
  | "geo_only"
  | "expiry_only";

export const LIFECYCLE_GOVERNANCE_ENDPOINTS: Readonly<
  Record<Batch13FeatureKey, string>
> = {
  "r29-f61":
    "/api/v2/bitlishortener/automated-partner-onboarding-r25-drip-sequences",
  "r29-f62":
    "/api/v2/bitlishortener/link-rot-monitor-broken-destination-auto-fallback",
  "r29-f63": "/api/v2/bitlishortener/utm-governance-taxonomy-enforcer-cleaner",
  "r29-f64":
    "/api/v2/bitlishortener/cross-channel-partner-asset-swipe-file-kit",
  "r29-f65":
    "/api/v2/bitlishortener/password-protected-expiring-geofenced-links",
};

export interface F61CreateInput {
  workspaceId: string;
  sequenceKey: string;
  programId: string;
  channel: F61Channel | string;
  triggerEvent: F61TriggerEvent | string;
  stepCount: number | string;
  initialDelayHours: number | string;
  stopOnActivation: boolean;
}

export interface F61CreatePayload {
  workspaceId: string;
  sequenceKey: string;
  programId: string;
  channel: F61Channel;
  triggerEvent: F61TriggerEvent;
  stepCount: number;
  initialDelayHours: number;
  stopOnActivation: boolean;
}

export interface F62CreateInput {
  workspaceId: string;
  monitorKey: string;
  linkPattern: string;
  fallbackUrl: string;
  checkCadence: F62CheckCadence | string;
  fallbackMode: F62FallbackMode | string;
  failureThreshold: number | string;
  autoRestoreOnRecovery: boolean;
}

export interface F62CreatePayload {
  workspaceId: string;
  monitorKey: string;
  linkPattern: string;
  fallbackUrl: string;
  checkCadence: F62CheckCadence;
  fallbackMode: F62FallbackMode;
  failureThreshold: number;
  autoRestoreOnRecovery: boolean;
}

export interface F63CreateInput {
  workspaceId: string;
  policyKey: string;
  enforcementMode: F63EnforcementMode | string;
  casePolicy: F63CasePolicy | string;
  requiredParams: string | ReadonlyArray<string>;
  allowedSources: string | ReadonlyArray<string>;
  stripUnknownParams: boolean;
  maxValueLength: number | string;
}

export interface F63CreatePayload {
  workspaceId: string;
  policyKey: string;
  enforcementMode: F63EnforcementMode;
  casePolicy: F63CasePolicy;
  requiredParams: string[];
  allowedSources: string[];
  stripUnknownParams: boolean;
  maxValueLength: number;
}

export interface F64CreateInput {
  workspaceId: string;
  kitSlug: string;
  kitTitle: string;
  channel: F64AssetChannel | string;
  visibilityScope: F64VisibilityScope | string;
  assetCount: number | string;
  brandTokens: string | ReadonlyArray<string>;
  autoEmbedTrackingLinks: boolean;
}

export interface F64CreatePayload {
  workspaceId: string;
  kitSlug: string;
  kitTitle: string;
  channel: F64AssetChannel;
  visibilityScope: F64VisibilityScope;
  assetCount: number;
  brandTokens: string[];
  autoEmbedTrackingLinks: boolean;
}

export interface F65CreateInput {
  workspaceId: string;
  policyKey: string;
  targetLinkId: string;
  accessScope: F65AccessScope | string;
  geoMode: F65GeoMode | string;
  countryCodes: string | ReadonlyArray<string>;
  expiryHours: number | string;
  passwordRequired: boolean;
  maxClicks: number | string;
}

export interface F65CreatePayload {
  workspaceId: string;
  policyKey: string;
  targetLinkId: string;
  accessScope: F65AccessScope;
  geoMode: F65GeoMode;
  countryCodes: string[];
  expiryHours: number;
  passwordRequired: boolean;
  maxClicks: number;
}

export interface LifecycleGovernancePatchPayload {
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

function normalizeStringList(value: string | ReadonlyArray<string>): string[] {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const entry = safeTrim(rawList[i]);
    if (entry.length > 0 && !seen.has(entry)) {
      seen.add(entry);
      result.push(entry);
    }
  }
  return result;
}

function normalizeCountryCodes(
  value: string | ReadonlyArray<string>,
): string[] {
  const items = normalizeStringList(value);
  const seen = new Set<string>();
  const result: string[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const code = items[i].toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && !seen.has(code)) {
      seen.add(code);
      result.push(code);
    }
  }
  return result;
}

function normalizeF61Channel(value: unknown): F61Channel {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "in_app" ||
    normalized === "slack" ||
    normalized === "webhook"
  ) {
    return normalized;
  }
  return "email";
}

function normalizeF61TriggerEvent(value: unknown): F61TriggerEvent {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "first_click_missing" ||
    normalized === "milestone_reached" ||
    normalized === "dormant_30d"
  ) {
    return normalized;
  }
  return "partner_approved";
}

function normalizeF62CheckCadence(value: unknown): F62CheckCadence {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "hourly" || normalized === "daily") {
    return normalized;
  }
  return "every_6h";
}

function normalizeF62FallbackMode(value: unknown): F62FallbackMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "redirect_301" || normalized === "interstitial") {
    return normalized;
  }
  return "redirect_302";
}

function normalizeF63EnforcementMode(value: unknown): F63EnforcementMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "block" || normalized === "warn") {
    return normalized;
  }
  return "auto_clean";
}

function normalizeF63CasePolicy(value: unknown): F63CasePolicy {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "preserve" || normalized === "snake_case") {
    return normalized;
  }
  return "lowercase";
}

function normalizeF64AssetChannel(value: unknown): F64AssetChannel {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "email" ||
    normalized === "blog" ||
    normalized === "paid_ads" ||
    normalized === "video"
  ) {
    return normalized;
  }
  return "social";
}

function normalizeF64VisibilityScope(value: unknown): F64VisibilityScope {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "approved_tier" || normalized === "invite_only") {
    return normalized;
  }
  return "all_partners";
}

function normalizeF65AccessScope(value: unknown): F65AccessScope {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "password_only" ||
    normalized === "geo_only" ||
    normalized === "expiry_only"
  ) {
    return normalized;
  }
  return "password_and_geo";
}

function normalizeF65GeoMode(value: unknown): F65GeoMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "deny_list" || normalized === "disabled") {
    return normalized;
  }
  return "allow_list";
}

export function buildF61CreatePayload(input: F61CreateInput): F61CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    sequenceKey: safeTrim(input.sequenceKey),
    programId: safeTrim(input.programId),
    channel: normalizeF61Channel(input.channel),
    triggerEvent: normalizeF61TriggerEvent(input.triggerEvent),
    stepCount: parseBoundedInteger(input.stepCount, 4, 1, 20),
    initialDelayHours: parseBoundedInteger(input.initialDelayHours, 24, 0, 720),
    stopOnActivation: Boolean(input.stopOnActivation),
  };
}

export function buildF62CreatePayload(input: F62CreateInput): F62CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    monitorKey: safeTrim(input.monitorKey),
    linkPattern: safeTrim(input.linkPattern),
    fallbackUrl: safeTrim(input.fallbackUrl),
    checkCadence: normalizeF62CheckCadence(input.checkCadence),
    fallbackMode: normalizeF62FallbackMode(input.fallbackMode),
    failureThreshold: parseBoundedInteger(input.failureThreshold, 3, 1, 10),
    autoRestoreOnRecovery: Boolean(input.autoRestoreOnRecovery),
  };
}

export function buildF63CreatePayload(input: F63CreateInput): F63CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    policyKey: safeTrim(input.policyKey),
    enforcementMode: normalizeF63EnforcementMode(input.enforcementMode),
    casePolicy: normalizeF63CasePolicy(input.casePolicy),
    requiredParams: normalizeStringList(input.requiredParams),
    allowedSources: normalizeStringList(input.allowedSources),
    stripUnknownParams: Boolean(input.stripUnknownParams),
    maxValueLength: parseBoundedInteger(input.maxValueLength, 128, 8, 512),
  };
}

export function buildF64CreatePayload(input: F64CreateInput): F64CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    kitSlug: safeTrim(input.kitSlug).toLowerCase(),
    kitTitle: safeTrim(input.kitTitle),
    channel: normalizeF64AssetChannel(input.channel),
    visibilityScope: normalizeF64VisibilityScope(input.visibilityScope),
    assetCount: parseBoundedInteger(input.assetCount, 10, 1, 500),
    brandTokens: normalizeStringList(input.brandTokens),
    autoEmbedTrackingLinks: Boolean(input.autoEmbedTrackingLinks),
  };
}

export function buildF65CreatePayload(input: F65CreateInput): F65CreatePayload {
  const geoMode = normalizeF65GeoMode(input.geoMode);
  return {
    workspaceId: safeTrim(input.workspaceId),
    policyKey: safeTrim(input.policyKey),
    targetLinkId: safeTrim(input.targetLinkId),
    accessScope: normalizeF65AccessScope(input.accessScope),
    geoMode,
    countryCodes:
      geoMode === "disabled" ? [] : normalizeCountryCodes(input.countryCodes),
    expiryHours: parseBoundedInteger(input.expiryHours, 168, 0, 8760),
    passwordRequired: Boolean(input.passwordRequired),
    maxClicks: parseBoundedInteger(input.maxClicks, 1000, 0, 10000000),
  };
}

export function getLifecycleGovernanceNextToggleStatus(
  currentStatus: unknown,
): "active" | "paused" {
  const normalized = safeTrim(currentStatus).toLowerCase();
  const isCurrentlyActive =
    normalized === "active" ||
    normalized === "enabled" ||
    normalized === "enforcing" ||
    normalized === "monitoring" ||
    normalized === "published" ||
    normalized === "running" ||
    normalized === "live";

  return isCurrentlyActive ? "paused" : "active";
}

export function buildLifecycleGovernancePatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): LifecycleGovernancePatchPayload {
  const payload: LifecycleGovernancePatchPayload = {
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
