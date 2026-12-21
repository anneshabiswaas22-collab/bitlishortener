export type Batch8FeatureKey =
  | "r29-f36"
  | "r29-f37"
  | "r29-f38"
  | "r29-f39"
  | "r29-f40";

export type F36ReplicationMode = "active-active" | "active-passive";

export type F38Theme = "system" | "light" | "dark";

export type F39Platform = "macos" | "windows" | "linux";

export type F40PlatformId = "P1" | "P2" | "P5";

export type F40BindingStatus = "standalone" | "bound" | "degraded";

export const GLOBAL_FEDERATION_ENDPOINTS: Readonly<
  Record<Batch8FeatureKey, string>
> = {
  "r29-f36":
    "/api/v2/bitlishortener/active-active-multi-region-geo-replication",
  "r29-f37":
    "/api/v2/bitlishortener/cross-org-federated-sharing-data-marketplace",
  "r29-f38": "/api/v2/bitlishortener/standalone-web-application",
  "r29-f39": "/api/v2/bitlishortener/standalone-desktop-application",
  "r29-f40":
    "/api/v2/bitlishortener/final-platform-integration-p1-meridian-revenue-os",
};

export interface F36CreateInput {
  workspaceId: string;
  shardKey: string;
  homeRegion: string;
  replicaRegions: ReadonlyArray<string> | string;
  replicationMode: F36ReplicationMode | string;
  ttfbBudgetMs: number | string;
}

export interface F36CreatePayload {
  workspaceId: string;
  shardKey: string;
  homeRegion: string;
  replicaRegions: string[];
  replicationMode: F36ReplicationMode;
  ttfbBudgetMs: number;
}

export interface F37CreateInput {
  workspaceId: string;
  federationKey: string;
  partnerOrgId: string;
  offeredScopes: ReadonlyArray<string> | string;
  requestedScopes: ReadonlyArray<string> | string;
}

export interface F37CreatePayload {
  workspaceId: string;
  federationKey: string;
  partnerOrgId: string;
  offeredScopes: string[];
  requestedScopes: string[];
}

export interface F38CreateInput {
  workspaceId: string;
  sessionKey: string;
  shellVersion: string;
  theme: F38Theme | string;
  commandPaletteEnabled: boolean;
  standaloneMode: boolean;
}

export interface F38CreatePayload {
  workspaceId: string;
  sessionKey: string;
  shellVersion: string;
  theme: F38Theme;
  commandPaletteEnabled: boolean;
  standaloneMode: boolean;
}

export interface F39CreateInput {
  workspaceId: string;
  deviceId: string;
  platform: F39Platform | string;
  lastSeq: number | string;
  airGappedMode: boolean;
  pendingOpsCount: number | string;
}

export interface F39CreatePayload {
  workspaceId: string;
  deviceId: string;
  platform: F39Platform;
  lastSeq: number;
  airGappedMode: boolean;
  pendingOpsCount: number;
}

export interface F40CreateInput {
  workspaceId: string;
  bindingKey: string;
  platformId: F40PlatformId | string;
  bindingStatus: F40BindingStatus | string;
  fallbackTimeoutMs: number | string;
}

export interface F40CreatePayload {
  workspaceId: string;
  bindingKey: string;
  platformId: F40PlatformId;
  bindingStatus: F40BindingStatus;
  fallbackTimeoutMs: number;
}

export interface GlobalFederationPatchPayload {
  id: string;
  expectedVersion: number;
  status: "active" | "paused";
  workspaceId?: string;
}

function parseBoundedInteger(
  value: number | string,
  fallback: number,
  minimum: number,
  maximum?: number,
): number {
  const numeric = typeof value === "number" ? value : Number(value.trim());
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

function parseStringList(value: ReadonlyArray<string> | string): string[] {
  if (typeof value === "string") {
    return value
      .split(/[,\n]/)
      .map((item: string) => item.trim())
      .filter((item: string) => item.length > 0);
  }
  return Array.from(value)
    .map((item: string) => item.trim())
    .filter((item: string) => item.length > 0);
}

function normalizeReplicationMode(value: string): F36ReplicationMode {
  return value.trim().toLowerCase() === "active-passive"
    ? "active-passive"
    : "active-active";
}

function normalizeTheme(value: string): F38Theme {
  const normalized = value.trim().toLowerCase();
  if (normalized === "light" || normalized === "dark") {
    return normalized;
  }
  return "system";
}

function normalizePlatform(value: string): F39Platform {
  const normalized = value.trim().toLowerCase();
  if (normalized === "windows" || normalized === "linux") {
    return normalized;
  }
  return "macos";
}

function normalizePlatformId(value: string): F40PlatformId {
  const normalized = value.trim().toUpperCase();
  if (normalized === "P2" || normalized === "P5") {
    return normalized;
  }
  return "P1";
}

function normalizeBindingStatus(value: string): F40BindingStatus {
  const normalized = value.trim().toLowerCase();
  if (normalized === "bound" || normalized === "degraded") {
    return normalized;
  }
  return "standalone";
}

export function buildF36CreatePayload(input: F36CreateInput): F36CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    shardKey: input.shardKey.trim(),
    homeRegion: input.homeRegion.trim(),
    replicaRegions: parseStringList(input.replicaRegions),
    replicationMode: normalizeReplicationMode(input.replicationMode),
    ttfbBudgetMs: parseBoundedInteger(input.ttfbBudgetMs, 50, 1),
  };
}

export function buildF37CreatePayload(input: F37CreateInput): F37CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    federationKey: input.federationKey.trim(),
    partnerOrgId: input.partnerOrgId.trim(),
    offeredScopes: parseStringList(input.offeredScopes),
    requestedScopes: parseStringList(input.requestedScopes),
  };
}

export function buildF38CreatePayload(input: F38CreateInput): F38CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    sessionKey: input.sessionKey.trim(),
    shellVersion: input.shellVersion.trim(),
    theme: normalizeTheme(input.theme),
    commandPaletteEnabled: Boolean(input.commandPaletteEnabled),
    standaloneMode: Boolean(input.standaloneMode),
  };
}

export function buildF39CreatePayload(input: F39CreateInput): F39CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    deviceId: input.deviceId.trim(),
    platform: normalizePlatform(input.platform),
    lastSeq: parseBoundedInteger(input.lastSeq, 0, 0),
    airGappedMode: Boolean(input.airGappedMode),
    pendingOpsCount: parseBoundedInteger(input.pendingOpsCount, 0, 0),
  };
}

export function buildF40CreatePayload(input: F40CreateInput): F40CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    bindingKey: input.bindingKey.trim(),
    platformId: normalizePlatformId(input.platformId),
    bindingStatus: normalizeBindingStatus(input.bindingStatus),
    fallbackTimeoutMs: parseBoundedInteger(input.fallbackTimeoutMs, 500, 1),
  };
}

export function getGlobalFederationNextToggleStatus(
  currentStatus: string,
): "active" | "paused" {
  const normalized = currentStatus.trim().toLowerCase();
  const isCurrentlyActive =
    normalized === "active" ||
    normalized === "enabled" ||
    normalized === "bound" ||
    normalized === "enforcing" ||
    normalized === "published" ||
    normalized === "synced" ||
    normalized === "completed";

  return isCurrentlyActive ? "paused" : "active";
}

export function buildGlobalFederationPatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): GlobalFederationPatchPayload {
  const payload: GlobalFederationPatchPayload = {
    id,
    expectedVersion,
    status,
  };
  if (workspaceId && workspaceId.trim().length > 0) {
    payload.workspaceId = workspaceId.trim();
  }
  return payload;
}
