export type Batch5FeatureKey =
  | "r29-f21"
  | "r29-f22"
  | "r29-f23"
  | "r29-f24"
  | "r29-f25";

export type F23EmbedMode = "signed_jwt" | "private_iframe" | "readonly_link";

export type F24TemplateName =
  | "executive_summary"
  | "attribution_audit"
  | "partner_payout"
  | "sla_compliance";

export const PLATFORM_EXPERIENCE_ENDPOINTS: Readonly<
  Record<Batch5FeatureKey, string>
> = {
  "r29-f21":
    "/api/v2/bitlishortener/edge-caching-streaming-latency-optimization",
  "r29-f22": "/api/v2/bitlishortener/r11-crdt-multiplayer-co-editing-presence",
  "r29-f23":
    "/api/v2/bitlishortener/r37-embedded-analytics-executive-dashboards",
  "r29-f24":
    "/api/v2/bitlishortener/r01-deterministic-pdf-branded-report-export",
  "r29-f25": "/api/v2/bitlishortener/r16-feature-flags-controlled-rollout-sdk",
};

export interface F21CreateInput {
  policyKey: string;
  routePattern: string;
  ttlSeconds: number | string;
  staleWhileRevalidate: number | string;
}

export interface F21CreatePayload {
  policyKey: string;
  routePattern: string;
  ttlSeconds: number;
  staleWhileRevalidate: number;
}

export interface F22CreateInput {
  docSlug: string;
  peerId: string;
  content: string;
}

export interface F22CreatePayload {
  docSlug: string;
  peerId: string;
  content: string;
}

export interface F23CreateInput {
  dashboardSlug: string;
  embedMode: F23EmbedMode | string;
  refreshSeconds: number | string;
}

export interface F23CreatePayload {
  dashboardSlug: string;
  embedMode: F23EmbedMode;
  refreshSeconds: number;
}

export interface F24CreateInput {
  reportSlug: string;
  templateName: F24TemplateName | string;
}

export interface F24CreatePayload {
  reportSlug: string;
  templateName: F24TemplateName;
}

export interface F25CreateInput {
  flagKey: string;
  rolloutPct: number | string;
  killSwitch: boolean;
}

export interface F25CreatePayload {
  flagKey: string;
  rolloutPct: number;
  killSwitch: boolean;
}

export interface PlatformExperiencePatchPayload {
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

function normalizeEmbedMode(value: string): F23EmbedMode {
  const normalized = value.trim().toLowerCase();
  if (normalized === "private_iframe" || normalized === "readonly_link") {
    return normalized;
  }
  return "signed_jwt";
}

function normalizeTemplateName(value: string): F24TemplateName {
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "attribution_audit" ||
    normalized === "partner_payout" ||
    normalized === "sla_compliance"
  ) {
    return normalized;
  }
  return "executive_summary";
}

export function buildF21CreatePayload(input: F21CreateInput): F21CreatePayload {
  return {
    policyKey: input.policyKey.trim(),
    routePattern: input.routePattern.trim(),
    ttlSeconds: parseBoundedInteger(input.ttlSeconds, 60, 0),
    staleWhileRevalidate: parseBoundedInteger(
      input.staleWhileRevalidate,
      30,
      0,
    ),
  };
}

export function buildF22CreatePayload(input: F22CreateInput): F22CreatePayload {
  return {
    docSlug: input.docSlug.trim(),
    peerId: input.peerId.trim(),
    content: input.content,
  };
}

export function buildF23CreatePayload(input: F23CreateInput): F23CreatePayload {
  return {
    dashboardSlug: input.dashboardSlug.trim(),
    embedMode: normalizeEmbedMode(input.embedMode),
    refreshSeconds: parseBoundedInteger(input.refreshSeconds, 60, 1),
  };
}

export function buildF24CreatePayload(input: F24CreateInput): F24CreatePayload {
  return {
    reportSlug: input.reportSlug.trim(),
    templateName: normalizeTemplateName(input.templateName),
  };
}

export function buildF25CreatePayload(input: F25CreateInput): F25CreatePayload {
  return {
    flagKey: input.flagKey.trim(),
    rolloutPct: parseBoundedInteger(input.rolloutPct, 0, 0, 100),
    killSwitch: Boolean(input.killSwitch),
  };
}

export function getPlatformExperienceNextToggleStatus(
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

export function buildPlatformExperiencePatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): PlatformExperiencePatchPayload {
  const payload: PlatformExperiencePatchPayload = {
    id,
    expectedVersion,
    status,
  };
  if (workspaceId && workspaceId.trim().length > 0) {
    payload.workspaceId = workspaceId.trim();
  }
  return payload;
}
