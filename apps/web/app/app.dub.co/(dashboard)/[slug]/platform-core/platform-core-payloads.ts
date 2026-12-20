export type Batch4FeatureKey =
  | "r29-f16"
  | "r29-f17"
  | "r29-f18"
  | "r29-f19"
  | "r29-f20";

export type F16Protocol = "openapi_3_1" | "grpc_proto3" | "dual";
export type F17StorageTier = "hot" | "warm" | "cold" | "archive";
export type F18Classification = "confidential" | "restricted" | "pii";
export type F19SourceProvider = "bitly" | "rebrandly" | "dub" | "csv" | "json";
export type F19TemplateSlug =
  | "saas-launch"
  | "creator-bio"
  | "ecommerce-promo"
  | "agency-client"
  | "support-hub";
export type F20PlanTier = "free" | "pro" | "business" | "enterprise";

export const PLATFORM_CORE_ENDPOINTS: Readonly<
  Record<Batch4FeatureKey, string>
> = {
  "r29-f16":
    "/api/v2/bitlishortener/frozen-v1-0-openapi-grpc-typed-client-sdks",
  "r29-f17": "/api/v2/bitlishortener/postgres-object-store-partitioning-backup",
  "r29-f18":
    "/api/v2/bitlishortener/r08-zero-knowledge-e2ee-sensitive-vault-mode",
  "r29-f19":
    "/api/v2/bitlishortener/zero-friction-importer-interactive-templates",
  "r29-f20": "/api/v2/bitlishortener/stripe-usage-metering-self-serve-billing",
};

export interface F16CreateInput {
  contractKey: string;
  specVersion: string;
  protocol: string;
  paths: ReadonlyArray<string> | string;
}

export interface F16EndpointPayload {
  path: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "RPC";
  operationId: string;
  requestFields: Array<{ name: string; type: "string"; required: boolean }>;
  responseFields: Array<{ name: string; type: "string"; required: boolean }>;
}

export interface F16CreatePayload {
  contractKey: string;
  specVersion: string;
  protocol: F16Protocol;
  status: "frozen";
  spec: {
    format: "openapi_3_1" | "grpc_proto3";
    packageName: string;
    endpoints: F16EndpointPayload[];
  };
  sdkTargets: Array<"typescript" | "python">;
}

export interface F17CreateInput {
  partitionKey: string;
  storageTier: F17StorageTier | string;
  retentionDays: number | string;
  snapshotRef: string;
}

export interface F17CreatePayload {
  partitionKey: string;
  storageTier: F17StorageTier;
  retentionDays: number;
  snapshotPayload: { snapshotRef: string };
}

export interface F18CreateInput {
  secretSlug: string;
  plaintext: string;
  classification: F18Classification | string;
}

export interface F18CreatePayload {
  secretSlug: string;
  plaintext: string;
  classification: F18Classification;
}

export interface F19ImportRow {
  shortKey: string;
  destinationUrl: string;
}

export interface F19CreateInput {
  sourceProvider: F19SourceProvider | string;
  templateSlug: string;
  rows: ReadonlyArray<F19ImportRow>;
}

export interface F19CreatePayload {
  sourceProvider: F19SourceProvider;
  templateSlug: F19TemplateSlug;
  rows: Array<{ url: string; slug?: string }>;
}

export interface F20CreateInput {
  meterName: string;
  planTier: F20PlanTier | string;
  units: number | string;
  unitPriceCents: number | string;
}

export interface F20CreatePayload {
  meterName: string;
  planTier: F20PlanTier;
  units: number;
  unitPriceCents: number;
}

export interface PlatformCorePatchPayload {
  id: string;
  expectedVersion: number;
  status: "active" | "paused";
  workspaceId?: string;
}

function parseNonNegativeInteger(
  value: number | string,
  fallback: number,
  minimum: number,
): number {
  const numeric = typeof value === "number" ? value : Number(value.trim());
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  const rounded = Math.trunc(numeric);
  return rounded < minimum ? minimum : rounded;
}

function normalizeProtocol(value: string): F16Protocol {
  const normalized = value.trim().toLowerCase();
  if (normalized === "grpc" || normalized === "grpc_proto3") {
    return "grpc_proto3";
  }
  if (normalized === "dual") {
    return "dual";
  }
  return "openapi_3_1";
}

function normalizeStorageTier(value: string): F17StorageTier {
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "warm" ||
    normalized === "cold" ||
    normalized === "archive"
  ) {
    return normalized;
  }
  return "hot";
}

function normalizeClassification(value: string): F18Classification {
  const normalized = value.trim().toLowerCase();
  if (normalized === "restricted" || normalized === "pii") {
    return normalized;
  }
  return "confidential";
}

function normalizeSourceProvider(value: string): F19SourceProvider {
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "bitly" ||
    normalized === "rebrandly" ||
    normalized === "dub" ||
    normalized === "json"
  ) {
    return normalized;
  }
  return "csv";
}

function normalizeTemplateSlug(value: string): F19TemplateSlug {
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "creator-bio" ||
    normalized === "ecommerce-promo" ||
    normalized === "agency-client" ||
    normalized === "support-hub"
  ) {
    return normalized;
  }
  return "saas-launch";
}

function normalizePlanTier(value: string): F20PlanTier {
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "free" ||
    normalized === "business" ||
    normalized === "enterprise"
  ) {
    return normalized;
  }
  return "pro";
}

function toOperationId(path: string, index: number): string {
  const cleaned = path
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return cleaned.length > 0 ? `op_${cleaned}` : `op_${index + 1}`;
}

export function parseImporterRows(raw: string): F19ImportRow[] {
  const lines = raw.split(/\r?\n/);
  const parsed: F19ImportRow[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.length === 0) {
      continue;
    }
    const commaIndex = trimmed.indexOf(",");
    if (commaIndex === -1) {
      continue;
    }
    const shortKey = trimmed.slice(0, commaIndex).trim();
    const destinationUrl = trimmed.slice(commaIndex + 1).trim();
    if (shortKey.length > 0 && destinationUrl.length > 0) {
      parsed.push({ shortKey, destinationUrl });
    }
  }

  return parsed;
}

export function buildF16CreatePayload(input: F16CreateInput): F16CreatePayload {
  const contractKey = input.contractKey.trim();
  const specVersion = input.specVersion.trim() || "1.0.0";
  const protocol = normalizeProtocol(input.protocol);

  const rawPaths: ReadonlyArray<string> =
    typeof input.paths === "string"
      ? input.paths.split(/[\r\n,]+/)
      : input.paths;

  const paths: string[] = [];
  for (let i = 0; i < rawPaths.length; i += 1) {
    const segment = rawPaths[i].trim();
    if (segment.length > 0) {
      paths.push(segment);
    }
  }
  const effectivePaths = paths.length > 0 ? paths : ["/api/v2/links"];

  return {
    contractKey,
    specVersion,
    protocol,
    status: "frozen",
    spec: {
      format: protocol === "grpc_proto3" ? "grpc_proto3" : "openapi_3_1",
      packageName: "@meridian/bitlishortener-sdk",
      endpoints: effectivePaths.map((p, idx) => ({
        path: p,
        method: protocol === "grpc_proto3" ? "RPC" : "GET",
        operationId: toOperationId(p, idx),
        requestFields: [],
        responseFields: [],
      })),
    },
    sdkTargets: ["typescript", "python"],
  };
}

export function buildF17CreatePayload(input: F17CreateInput): F17CreatePayload {
  return {
    partitionKey: input.partitionKey.trim(),
    storageTier: normalizeStorageTier(input.storageTier),
    retentionDays: parseNonNegativeInteger(input.retentionDays, 90, 1),
    snapshotPayload: { snapshotRef: input.snapshotRef.trim() },
  };
}

export function buildF18CreatePayload(input: F18CreateInput): F18CreatePayload {
  return {
    secretSlug: input.secretSlug.trim(),
    plaintext: input.plaintext,
    classification: normalizeClassification(input.classification),
  };
}

export function buildF19CreatePayload(input: F19CreateInput): F19CreatePayload {
  const sanitizedRows: Array<{ url: string; slug?: string }> = [];
  for (let i = 0; i < input.rows.length; i += 1) {
    const shortKey = input.rows[i].shortKey.trim();
    const destinationUrl = input.rows[i].destinationUrl.trim();
    if (destinationUrl.length > 0) {
      sanitizedRows.push({
        url: destinationUrl,
        ...(shortKey.length > 0 ? { slug: shortKey } : {}),
      });
    }
  }

  return {
    sourceProvider: normalizeSourceProvider(input.sourceProvider),
    templateSlug: normalizeTemplateSlug(input.templateSlug),
    rows: sanitizedRows,
  };
}

export function buildF20CreatePayload(input: F20CreateInput): F20CreatePayload {
  return {
    meterName: input.meterName.trim(),
    planTier: normalizePlanTier(input.planTier),
    units: parseNonNegativeInteger(input.units, 1, 1),
    unitPriceCents: parseNonNegativeInteger(input.unitPriceCents, 0, 0),
  };
}

export function getPlatformCoreNextToggleStatus(
  currentStatus: string,
): "active" | "paused" {
  const normalized = currentStatus.trim().toLowerCase();
  const isCurrentlyActive =
    normalized === "active" ||
    normalized === "enabled" ||
    normalized === "enforcing" ||
    normalized === "published" ||
    normalized === "synced" ||
    normalized === "completed";

  return isCurrentlyActive ? "paused" : "active";
}

export function buildPlatformCorePatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): PlatformCorePatchPayload {
  const payload: PlatformCorePatchPayload = {
    id,
    expectedVersion,
    status,
  };
  if (workspaceId && workspaceId.trim().length > 0) {
    payload.workspaceId = workspaceId.trim();
  }
  return payload;
}
