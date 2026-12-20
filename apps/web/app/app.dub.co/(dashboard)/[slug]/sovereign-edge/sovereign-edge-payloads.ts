export type Batch7FeatureKey =
  | "r29-f31"
  | "r29-f32"
  | "r29-f33"
  | "r29-f34"
  | "r29-f35";

export type F32SandboxTier = "isolate" | "wasm" | "worker";

export type F33TextDirection = "ltr" | "rtl";

export const SOVEREIGN_EDGE_ENDPOINTS: Readonly<
  Record<Batch7FeatureKey, string>
> = {
  "r29-f31": "/api/v2/bitlishortener/air-gapped-sovereign-docker-helm-bundle",
  "r29-f32": "/api/v2/bitlishortener/sandboxed-plugin-marketplace-hook-runtime",
  "r29-f33": "/api/v2/bitlishortener/full-i18n-rtl-regional-compliance-pack",
  "r29-f34": "/api/v2/bitlishortener/offline-first-responsive-pwa-push-alerts",
  "r29-f35":
    "/api/v2/bitlishortener/self-optimizing-autonomous-domain-agent-v2",
};

export interface F31CreateInput {
  workspaceId: string;
  releaseKey: string;
  chartVersion: string;
  airGapped: boolean;
  registryMirror: string;
  imageDigests: ReadonlyArray<string> | string;
}

export interface F31CreatePayload {
  workspaceId: string;
  releaseKey: string;
  chartVersion: string;
  airGapped: boolean;
  registryMirror: string;
  imageDigests: string[];
}

export interface F32CreateInput {
  workspaceId: string;
  pluginKey: string;
  hookEvent: string;
  sandboxTier: F32SandboxTier | string;
  capabilities: ReadonlyArray<string> | string;
  coldStartBudgetMs: number | string;
}

export interface F32CreatePayload {
  workspaceId: string;
  pluginKey: string;
  hookEvent: string;
  sandboxTier: F32SandboxTier;
  capabilities: string[];
  coldStartBudgetMs: number;
}

export interface F33CreateInput {
  workspaceId: string;
  bundleKey: string;
  locale: string;
  direction: F33TextDirection | string;
  regionCode: string;
  messages: Record<string, string> | string;
}

export interface F33CreatePayload {
  workspaceId: string;
  bundleKey: string;
  locale: string;
  direction: F33TextDirection;
  regionCode: string;
  messages: Record<string, string>;
}

export interface F34CreateInput {
  workspaceId: string;
  deviceKey: string;
  cursorSeq: number | string;
  pushEnabled: boolean;
  pendingMutations: number | string;
}

export interface F34CreatePayload {
  workspaceId: string;
  deviceKey: string;
  cursorSeq: number;
  pushEnabled: boolean;
  pendingMutations: number;
}

export interface F35CreateInput {
  workspaceId: string;
  runKey: string;
  domainScope: string;
  maxSteps: number | string;
  objective: string;
}

export interface F35CreatePayload {
  workspaceId: string;
  runKey: string;
  domainScope: string;
  maxSteps: number;
  objective: string;
}

export interface SovereignEdgePatchPayload {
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
  return value.map((item) => item.trim()).filter((item) => item.length > 0);
}

function parseMessagesRecord(
  value: Record<string, string> | string,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return result;
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        !Array.isArray(parsed)
      ) {
        const entries = Object.entries(parsed as Record<string, unknown>);
        for (let i = 0; i < entries.length; i += 1) {
          const [key, val] = entries[i];
          const cleanKey = key.trim();
          if (cleanKey.length > 0 && typeof val === "string") {
            result[cleanKey] = val;
          } else if (cleanKey.length > 0 && val !== null && val !== undefined) {
            result[cleanKey] = String(val);
          }
        }
        return result;
      }
    } catch (_jsonErr) {
      // Fall back to line-based key=value or key: value parsing.
    }

    const lines = trimmed.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (line.length === 0) {
        continue;
      }
      const sepIndex = line.includes("=")
        ? line.indexOf("=")
        : line.indexOf(":");
      if (sepIndex > 0) {
        const cleanKey = line.slice(0, sepIndex).trim();
        const cleanVal = line.slice(sepIndex + 1).trim();
        if (cleanKey.length > 0) {
          result[cleanKey] = cleanVal;
        }
      }
    }
    return result;
  }

  const entries = Object.entries(value);
  for (let i = 0; i < entries.length; i += 1) {
    const [key, val] = entries[i];
    const cleanKey = key.trim();
    if (cleanKey.length > 0) {
      result[cleanKey] = val;
    }
  }
  return result;
}

function normalizeSandboxTier(value: string): F32SandboxTier {
  const normalized = value.trim().toLowerCase();
  if (normalized === "wasm" || normalized === "worker") {
    return normalized;
  }
  return "isolate";
}

function normalizeDirection(value: string): F33TextDirection {
  return value.trim().toLowerCase() === "rtl" ? "rtl" : "ltr";
}

export function buildF31CreatePayload(input: F31CreateInput): F31CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    releaseKey: input.releaseKey.trim(),
    chartVersion: input.chartVersion.trim(),
    airGapped: Boolean(input.airGapped),
    registryMirror: input.registryMirror.trim(),
    imageDigests: parseStringList(input.imageDigests),
  };
}

export function buildF32CreatePayload(input: F32CreateInput): F32CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    pluginKey: input.pluginKey.trim(),
    hookEvent: input.hookEvent.trim(),
    sandboxTier: normalizeSandboxTier(input.sandboxTier),
    capabilities: parseStringList(input.capabilities),
    coldStartBudgetMs: parseBoundedInteger(input.coldStartBudgetMs, 50, 1),
  };
}

export function buildF33CreatePayload(input: F33CreateInput): F33CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    bundleKey: input.bundleKey.trim(),
    locale: input.locale.trim(),
    direction: normalizeDirection(input.direction),
    regionCode: input.regionCode.trim(),
    messages: parseMessagesRecord(input.messages),
  };
}

export function buildF34CreatePayload(input: F34CreateInput): F34CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    deviceKey: input.deviceKey.trim(),
    cursorSeq: parseBoundedInteger(input.cursorSeq, 0, 0),
    pushEnabled: Boolean(input.pushEnabled),
    pendingMutations: parseBoundedInteger(input.pendingMutations, 0, 0),
  };
}

export function buildF35CreatePayload(input: F35CreateInput): F35CreatePayload {
  return {
    workspaceId: input.workspaceId.trim(),
    runKey: input.runKey.trim(),
    domainScope: input.domainScope.trim(),
    maxSteps: parseBoundedInteger(input.maxSteps, 10, 1),
    objective: input.objective.trim(),
  };
}

export function getSovereignEdgeNextToggleStatus(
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

export function buildSovereignEdgePatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): SovereignEdgePatchPayload {
  const payload: SovereignEdgePatchPayload = {
    id,
    expectedVersion,
    status,
  };
  if (workspaceId && workspaceId.trim().length > 0) {
    payload.workspaceId = workspaceId.trim();
  }
  return payload;
}
