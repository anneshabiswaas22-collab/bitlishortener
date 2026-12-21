export type Batch14FeatureKey =
  | "r29-f66"
  | "r29-f67"
  | "r29-f68"
  | "r29-f69"
  | "r29-f70";

export type F66SourcePlatform = "bitly" | "rebrandly" | "dub" | "csv";

export type F66MigrationMode =
  | "zero_downtime_cutover"
  | "shadow_sync"
  | "backfill_only";

export type F67Category =
  | "saas"
  | "ecommerce"
  | "creator_tools"
  | "fintech"
  | "b2b_services";

export type F67VisibilityMode =
  | "public_marketplace"
  | "vetted_partners"
  | "invite_only";

export type F68BillingMode =
  | "unified_invoice"
  | "client_passthrough"
  | "hybrid_split";

export type F68SeatTier = "starter" | "growth" | "enterprise";

export type F69CardTheme =
  | "minimal_light"
  | "midnight_dark"
  | "gradient_brand"
  | "editorial";

export type F69AspectRatio = "1200x630" | "1600x900" | "1080x1080";

export type F70EndpointScope =
  | "links_read"
  | "links_write"
  | "attribution_read"
  | "full_ops";

export type F70AuthMode = "oauth_pkce" | "scoped_api_key" | "mtls";

export const MIGRATION_ECOSYSTEM_ENDPOINTS: Readonly<
  Record<Batch14FeatureKey, string>
> = {
  "r29-f66":
    "/api/v2/bitlishortener/one-click-bitly-rebrandly-dub-zero-downtime-import",
  "r29-f67":
    "/api/v2/bitlishortener/affiliate-marketplace-opt-in-partner-discovery",
  "r29-f68":
    "/api/v2/bitlishortener/agency-multi-client-workspace-unified-billing",
  "r29-f69":
    "/api/v2/bitlishortener/opengraph-dynamic-social-preview-card-generator",
  "r29-f70": "/api/v2/bitlishortener/mcp-server-agentic-link-attribution-ops",
};

export interface F66CreateInput {
  workspaceId: string;
  importKey: string;
  sourcePlatform: F66SourcePlatform | string;
  migrationMode: F66MigrationMode | string;
  sourceDomain: string;
  batchSize: number | string;
  preserveAnalyticsHistory: boolean;
  cutoverVerified: boolean;
}

export interface F66CreatePayload {
  workspaceId: string;
  importKey: string;
  sourcePlatform: F66SourcePlatform;
  migrationMode: F66MigrationMode;
  sourceDomain: string;
  batchSize: number;
  preserveAnalyticsHistory: boolean;
  cutoverVerified: boolean;
}

export interface F67CreateInput {
  workspaceId: string;
  listingSlug: string;
  listingTitle: string;
  category: F67Category | string;
  visibilityMode: F67VisibilityMode | string;
  commissionRateBps: number | string;
  geoTargets: string | ReadonlyArray<string>;
  autoApproveVerified: boolean;
}

export interface F67CreatePayload {
  workspaceId: string;
  listingSlug: string;
  listingTitle: string;
  category: F67Category;
  visibilityMode: F67VisibilityMode;
  commissionRateBps: number;
  geoTargets: string[];
  autoApproveVerified: boolean;
}

export interface F68CreateInput {
  workspaceId: string;
  agencyKey: string;
  clientName: string;
  billingMode: F68BillingMode | string;
  seatTier: F68SeatTier | string;
  clientSeatLimit: number | string;
  sharedDomainPool: string | ReadonlyArray<string>;
  consolidateUsageMetering: boolean;
}

export interface F68CreatePayload {
  workspaceId: string;
  agencyKey: string;
  clientName: string;
  billingMode: F68BillingMode;
  seatTier: F68SeatTier;
  clientSeatLimit: number;
  sharedDomainPool: string[];
  consolidateUsageMetering: boolean;
}

export interface F69CreateInput {
  workspaceId: string;
  templateKey: string;
  templateTitle: string;
  cardTheme: F69CardTheme | string;
  aspectRatio: F69AspectRatio | string;
  brandAccentHex: string;
  cacheTtlSeconds: number | string;
  includeDynamicMetrics: boolean;
}

export interface F69CreatePayload {
  workspaceId: string;
  templateKey: string;
  templateTitle: string;
  cardTheme: F69CardTheme;
  aspectRatio: F69AspectRatio;
  brandAccentHex: string;
  cacheTtlSeconds: number;
  includeDynamicMetrics: boolean;
}

export interface F70CreateInput {
  workspaceId: string;
  serverKey: string;
  endpointScope: F70EndpointScope | string;
  authMode: F70AuthMode | string;
  allowedTools: string | ReadonlyArray<string>;
  rateLimitRpm: number | string;
  requireHumanApproval: boolean;
  dryRunOnly: boolean;
}

export interface F70CreatePayload {
  workspaceId: string;
  serverKey: string;
  endpointScope: F70EndpointScope;
  authMode: F70AuthMode;
  allowedTools: string[];
  rateLimitRpm: number;
  requireHumanApproval: boolean;
  dryRunOnly: boolean;
}

export interface MigrationEcosystemPatchPayload {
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

function normalizeHexColor(value: unknown, fallback: string): string {
  const trimmed = safeTrim(value);
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return fallback;
}

function normalizeF66SourcePlatform(value: unknown): F66SourcePlatform {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "rebrandly" ||
    normalized === "dub" ||
    normalized === "csv"
  ) {
    return normalized;
  }
  return "bitly";
}

function normalizeF66MigrationMode(value: unknown): F66MigrationMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "shadow_sync" || normalized === "backfill_only") {
    return normalized;
  }
  return "zero_downtime_cutover";
}

function normalizeF67Category(value: unknown): F67Category {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "ecommerce" ||
    normalized === "creator_tools" ||
    normalized === "fintech" ||
    normalized === "b2b_services"
  ) {
    return normalized;
  }
  return "saas";
}

function normalizeF67VisibilityMode(value: unknown): F67VisibilityMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "vetted_partners" || normalized === "invite_only") {
    return normalized;
  }
  return "public_marketplace";
}

function normalizeF68BillingMode(value: unknown): F68BillingMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "client_passthrough" || normalized === "hybrid_split") {
    return normalized;
  }
  return "unified_invoice";
}

function normalizeF68SeatTier(value: unknown): F68SeatTier {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "starter" || normalized === "enterprise") {
    return normalized;
  }
  return "growth";
}

function normalizeF69CardTheme(value: unknown): F69CardTheme {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "midnight_dark" ||
    normalized === "gradient_brand" ||
    normalized === "editorial"
  ) {
    return normalized;
  }
  return "minimal_light";
}

function normalizeF69AspectRatio(value: unknown): F69AspectRatio {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "1600x900" || normalized === "1080x1080") {
    return normalized;
  }
  return "1200x630";
}

function normalizeF70EndpointScope(value: unknown): F70EndpointScope {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "links_write" ||
    normalized === "attribution_read" ||
    normalized === "full_ops"
  ) {
    return normalized;
  }
  return "links_read";
}

function normalizeF70AuthMode(value: unknown): F70AuthMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "scoped_api_key" || normalized === "mtls") {
    return normalized;
  }
  return "oauth_pkce";
}

export function buildF66CreatePayload(input: F66CreateInput): F66CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    importKey: safeTrim(input.importKey),
    sourcePlatform: normalizeF66SourcePlatform(input.sourcePlatform),
    migrationMode: normalizeF66MigrationMode(input.migrationMode),
    sourceDomain: safeTrim(input.sourceDomain).toLowerCase(),
    batchSize: parseBoundedInteger(input.batchSize, 1000, 1, 50000),
    preserveAnalyticsHistory: Boolean(input.preserveAnalyticsHistory),
    cutoverVerified: Boolean(input.cutoverVerified),
  };
}

export function buildF67CreatePayload(input: F67CreateInput): F67CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    listingSlug: safeTrim(input.listingSlug).toLowerCase(),
    listingTitle: safeTrim(input.listingTitle),
    category: normalizeF67Category(input.category),
    visibilityMode: normalizeF67VisibilityMode(input.visibilityMode),
    commissionRateBps: parseBoundedInteger(
      input.commissionRateBps,
      2000,
      0,
      10000,
    ),
    geoTargets: normalizeCountryCodes(input.geoTargets),
    autoApproveVerified: Boolean(input.autoApproveVerified),
  };
}

export function buildF68CreatePayload(input: F68CreateInput): F68CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    agencyKey: safeTrim(input.agencyKey),
    clientName: safeTrim(input.clientName),
    billingMode: normalizeF68BillingMode(input.billingMode),
    seatTier: normalizeF68SeatTier(input.seatTier),
    clientSeatLimit: parseBoundedInteger(input.clientSeatLimit, 25, 1, 1000),
    sharedDomainPool: normalizeStringList(input.sharedDomainPool).map((d) =>
      d.toLowerCase(),
    ),
    consolidateUsageMetering: Boolean(input.consolidateUsageMetering),
  };
}

export function buildF69CreatePayload(input: F69CreateInput): F69CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    templateKey: safeTrim(input.templateKey),
    templateTitle: safeTrim(input.templateTitle),
    cardTheme: normalizeF69CardTheme(input.cardTheme),
    aspectRatio: normalizeF69AspectRatio(input.aspectRatio),
    brandAccentHex: normalizeHexColor(input.brandAccentHex, "#111827"),
    cacheTtlSeconds: parseBoundedInteger(
      input.cacheTtlSeconds,
      3600,
      60,
      604800,
    ),
    includeDynamicMetrics: Boolean(input.includeDynamicMetrics),
  };
}

export function buildF70CreatePayload(input: F70CreateInput): F70CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    serverKey: safeTrim(input.serverKey),
    endpointScope: normalizeF70EndpointScope(input.endpointScope),
    authMode: normalizeF70AuthMode(input.authMode),
    allowedTools: normalizeStringList(input.allowedTools),
    rateLimitRpm: parseBoundedInteger(input.rateLimitRpm, 120, 10, 10000),
    requireHumanApproval: Boolean(input.requireHumanApproval),
    dryRunOnly: Boolean(input.dryRunOnly),
  };
}

export function getMigrationEcosystemNextToggleStatus(
  currentStatus: unknown,
): "active" | "paused" {
  const normalized = safeTrim(currentStatus).toLowerCase();
  const isCurrentlyActive =
    normalized === "active" ||
    normalized === "enabled" ||
    normalized === "running" ||
    normalized === "syncing" ||
    normalized === "listed" ||
    normalized === "published" ||
    normalized === "live";

  return isCurrentlyActive ? "paused" : "active";
}

export function buildMigrationEcosystemPatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): MigrationEcosystemPatchPayload {
  const payload: MigrationEcosystemPatchPayload = {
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
