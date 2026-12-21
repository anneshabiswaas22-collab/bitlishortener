export type Batch12FeatureKey =
  | "r29-f56"
  | "r29-f57"
  | "r29-f58"
  | "r29-f59"
  | "r29-f60";

export type F56ActionMode = "block" | "quarantine" | "warn";

export type F57ModelType = "tiered" | "recurring" | "lifetime";

export type F57CommissionUnit = "percentage" | "flat_cents";

export type F58TlsMode = "auto_managed" | "custom_cert" | "hsts_strict";

export type F59SourceFormat = "csv" | "jsonl" | "api_batch";

export type F59QrFormat = "none" | "svg" | "png";

export type F60TargetEngine = "posthog_r07" | "sql_bi_r37" | "dual_sync";

export type F60SyncMode = "incremental" | "backfill" | "cdc";

export const TRUST_SCALE_ENDPOINTS: Readonly<
  Record<Batch12FeatureKey, string>
> = {
  "r29-f56":
    "/api/v2/bitlishortener/real-time-phishing-malware-brand-abuse-guard",
  "r29-f57":
    "/api/v2/bitlishortener/tiered-recurring-lifetime-commission-rules",
  "r29-f58":
    "/api/v2/bitlishortener/white-label-custom-domain-zero-branding-portal",
  "r29-f59": "/api/v2/bitlishortener/bulk-csv-api-link-qr-factory-100k-batch",
  "r29-f60":
    "/api/v2/bitlishortener/native-r07-posthog-r37-sql-bi-attribution-sync",
};

export interface F56CreateInput {
  workspaceId: string;
  guardKey: string;
  targetDomainOrPattern: string;
  actionMode: F56ActionMode | string;
  riskThresholdScore: number | string;
  threatFeeds: string | ReadonlyArray<string>;
  blockSubdomains: boolean;
  notifySecurityEmail: string;
}

export interface F56CreatePayload {
  workspaceId: string;
  guardKey: string;
  targetDomainOrPattern: string;
  actionMode: F56ActionMode;
  riskThresholdScore: number;
  threatFeeds: string[];
  blockSubdomains: boolean;
  notifySecurityEmail: string;
}

export interface F57CreateInput {
  workspaceId: string;
  ruleKey: string;
  programId: string;
  modelType: F57ModelType | string;
  commissionUnit: F57CommissionUnit | string;
  baseRateValue: number | string;
  currency: string;
  recurringMonths: number | string;
  tierThresholdCents: number | string;
}

export interface F57CreatePayload {
  workspaceId: string;
  ruleKey: string;
  programId: string;
  modelType: F57ModelType;
  commissionUnit: F57CommissionUnit;
  baseRateValue: number;
  currency: string;
  recurringMonths: number;
  tierThresholdCents: number;
}

export interface F58CreateInput {
  workspaceId: string;
  portalSlug: string;
  customDomain: string;
  brandName: string;
  tlsMode: F58TlsMode | string;
  primaryHex: string;
  hidePlatformBranding: boolean;
  supportEmail: string;
}

export interface F58CreatePayload {
  workspaceId: string;
  portalSlug: string;
  customDomain: string;
  brandName: string;
  tlsMode: F58TlsMode;
  primaryHex: string;
  hidePlatformBranding: boolean;
  supportEmail: string;
}

export interface F59CreateInput {
  workspaceId: string;
  batchKey: string;
  sourceFormat: F59SourceFormat | string;
  totalItems: number | string;
  chunkSize: number | string;
  generateQr: boolean;
  qrFormat: F59QrFormat | string;
  destinationPrefix: string;
}

export interface F59CreatePayload {
  workspaceId: string;
  batchKey: string;
  sourceFormat: F59SourceFormat;
  totalItems: number;
  chunkSize: number;
  generateQr: boolean;
  qrFormat: F59QrFormat;
  destinationPrefix: string;
}

export interface F60CreateInput {
  workspaceId: string;
  syncKey: string;
  targetEngine: F60TargetEngine | string;
  destinationRef: string;
  syncMode: F60SyncMode | string;
  cadenceMinutes: number | string;
  lookbackDays: number | string;
  includeRevenueEvents: boolean;
}

export interface F60CreatePayload {
  workspaceId: string;
  syncKey: string;
  targetEngine: F60TargetEngine;
  destinationRef: string;
  syncMode: F60SyncMode;
  cadenceMinutes: number;
  lookbackDays: number;
  includeRevenueEvents: boolean;
}

export interface TrustScalePatchPayload {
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

function normalizeActionMode(value: unknown): F56ActionMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "quarantine" || normalized === "warn") {
    return normalized;
  }
  return "block";
}

function normalizeModelType(value: unknown): F57ModelType {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "recurring" || normalized === "lifetime") {
    return normalized;
  }
  return "tiered";
}

function normalizeCommissionUnit(value: unknown): F57CommissionUnit {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "flat_cents") {
    return normalized;
  }
  return "percentage";
}

function normalizeTlsMode(value: unknown): F58TlsMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "custom_cert" || normalized === "hsts_strict") {
    return normalized;
  }
  return "auto_managed";
}

function normalizeSourceFormat(value: unknown): F59SourceFormat {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "jsonl" || normalized === "api_batch") {
    return normalized;
  }
  return "csv";
}

function normalizeQrFormat(value: unknown): F59QrFormat {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "svg" || normalized === "png") {
    return normalized;
  }
  return "none";
}

function normalizeTargetEngine(value: unknown): F60TargetEngine {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "sql_bi_r37" || normalized === "dual_sync") {
    return normalized;
  }
  return "posthog_r07";
}

function normalizeSyncMode(value: unknown): F60SyncMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "backfill" || normalized === "cdc") {
    return normalized;
  }
  return "incremental";
}

function normalizeCurrency(value: unknown): string {
  const normalized = safeTrim(value).toUpperCase();
  return normalized.length === 3 ? normalized : "USD";
}

function normalizeHexColor(value: unknown, fallback: string): string {
  const trimmed = safeTrim(value);
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toUpperCase() : fallback;
}

export function buildF56CreatePayload(input: F56CreateInput): F56CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    guardKey: safeTrim(input.guardKey),
    targetDomainOrPattern: safeTrim(input.targetDomainOrPattern).toLowerCase(),
    actionMode: normalizeActionMode(input.actionMode),
    riskThresholdScore: parseBoundedInteger(
      input.riskThresholdScore,
      80,
      1,
      100,
    ),
    threatFeeds: normalizeStringList(input.threatFeeds),
    blockSubdomains: Boolean(input.blockSubdomains),
    notifySecurityEmail: safeTrim(input.notifySecurityEmail).toLowerCase(),
  };
}

export function buildF57CreatePayload(input: F57CreateInput): F57CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    ruleKey: safeTrim(input.ruleKey),
    programId: safeTrim(input.programId),
    modelType: normalizeModelType(input.modelType),
    commissionUnit: normalizeCommissionUnit(input.commissionUnit),
    baseRateValue: parseBoundedInteger(input.baseRateValue, 15, 1),
    currency: normalizeCurrency(input.currency),
    recurringMonths: parseBoundedInteger(input.recurringMonths, 12, 0, 120),
    tierThresholdCents: parseBoundedInteger(
      input.tierThresholdCents,
      100000,
      0,
      1000000000,
    ),
  };
}

export function buildF58CreatePayload(input: F58CreateInput): F58CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    portalSlug: safeTrim(input.portalSlug).toLowerCase(),
    customDomain: safeTrim(input.customDomain).toLowerCase(),
    brandName: safeTrim(input.brandName),
    tlsMode: normalizeTlsMode(input.tlsMode),
    primaryHex: normalizeHexColor(input.primaryHex, "#111827"),
    hidePlatformBranding: Boolean(input.hidePlatformBranding),
    supportEmail: safeTrim(input.supportEmail).toLowerCase(),
  };
}

export function buildF59CreatePayload(input: F59CreateInput): F59CreatePayload {
  const generateQr = Boolean(input.generateQr);
  const rawFormat = normalizeQrFormat(input.qrFormat);
  return {
    workspaceId: safeTrim(input.workspaceId),
    batchKey: safeTrim(input.batchKey),
    sourceFormat: normalizeSourceFormat(input.sourceFormat),
    totalItems: parseBoundedInteger(input.totalItems, 1000, 1, 100000),
    chunkSize: parseBoundedInteger(input.chunkSize, 500, 50, 5000),
    generateQr,
    qrFormat: generateQr && rawFormat === "none" ? "svg" : rawFormat,
    destinationPrefix: safeTrim(input.destinationPrefix),
  };
}

export function buildF60CreatePayload(input: F60CreateInput): F60CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    syncKey: safeTrim(input.syncKey),
    targetEngine: normalizeTargetEngine(input.targetEngine),
    destinationRef: safeTrim(input.destinationRef),
    syncMode: normalizeSyncMode(input.syncMode),
    cadenceMinutes: parseBoundedInteger(input.cadenceMinutes, 15, 1, 1440),
    lookbackDays: parseBoundedInteger(input.lookbackDays, 30, 1, 365),
    includeRevenueEvents: Boolean(input.includeRevenueEvents),
  };
}

export function getTrustScaleNextToggleStatus(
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

export function buildTrustScalePatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): TrustScalePatchPayload {
  const payload: TrustScalePatchPayload = {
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
