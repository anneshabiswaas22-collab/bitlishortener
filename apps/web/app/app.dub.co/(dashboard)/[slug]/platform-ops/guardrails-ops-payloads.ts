export type Batch3FeatureKey =
  | "r29-f11"
  | "r29-f12"
  | "r29-f13"
  | "r29-f14"
  | "r29-f15";

export interface Batch3FeatureTabSummary {
  key: Batch3FeatureKey;
}

export function buildBatch3CreatePayload(
  tab: Batch3FeatureTabSummary,
  workspaceId: string,
  name: string,
  status: string,
  primaryValue: string,
  secondaryValue: string,
): Record<string, unknown> {
  const normalizedStatus: "active" | "paused" =
    status.trim().toLowerCase() === "paused" ? "paused" : "active";

  if (tab.key === "r29-f11") {
    const trimmedPrimary = primaryValue.trim();
    const trimmedSecondary = secondaryValue.trim();
    const parsedRate =
      trimmedSecondary.length > 0 ? Number(trimmedSecondary) : NaN;
    const sampleRate =
      !isNaN(parsedRate) && isFinite(parsedRate)
        ? Math.min(1, Math.max(0, parsedRate))
        : 0.1;

    return {
      workspaceId,
      windowName: name,
      serviceName: trimmedPrimary.length > 0 ? trimmedPrimary : "edge-redirect",
      sampleRate,
      errorBudgetPct: 99.9,
      status: normalizedStatus,
    };
  }

  if (tab.key === "r29-f12") {
    const trimmedPrimary = primaryValue.trim();
    const trimmedSecondary = secondaryValue.trim().toLowerCase();

    return {
      workspaceId,
      toolName: name,
      argumentsJson: {
        target: trimmedPrimary.length > 0 ? trimmedPrimary : "links.list",
      },
      requireApproval: trimmedSecondary !== "auto",
      status: normalizedStatus,
    };
  }

  if (tab.key === "r29-f13") {
    const trimmedPrimary = primaryValue.trim();
    const trimmedSecondary = secondaryValue.trim();

    return {
      workspaceId,
      eventType:
        trimmedPrimary.length > 0
          ? trimmedPrimary
          : "com.meridian.r29.link.created.v1",
      targetWorkflow: name,
      eventPayload: {
        source: trimmedSecondary.length > 0 ? trimmedSecondary : "dashboard",
      },
      status: normalizedStatus,
    };
  }

  if (tab.key === "r29-f14") {
    const trimmedPrimary = primaryValue.trim();
    const trimmedSecondary = secondaryValue.trim();

    return {
      workspaceId,
      indexName: name,
      cursorToken: trimmedPrimary.length > 0 ? trimmedPrimary : "cursor_0",
      queryText: trimmedSecondary.length > 0 ? trimmedSecondary : "short links",
      status: normalizedStatus,
    };
  }

  const trimmedPrimary = primaryValue.trim();
  return {
    workspaceId,
    suiteName: name,
    contractEndpoints: [
      {
        path:
          trimmedPrimary.length > 0 ? trimmedPrimary : "/api/v2/bitlishortener",
        method: "GET",
        schemaHash: "sha256_baseline_v1",
      },
    ],
    status: normalizedStatus,
  };
}

export function getBatch3NextToggleStatus(
  currentStatus: string,
): "active" | "paused" {
  const normalized = currentStatus.trim().toLowerCase();
  const isCurrentlyActive =
    normalized === "active" ||
    normalized === "enabled" ||
    normalized === "enforcing" ||
    normalized === "synced" ||
    normalized === "passing";

  return isCurrentlyActive ? "paused" : "active";
}
