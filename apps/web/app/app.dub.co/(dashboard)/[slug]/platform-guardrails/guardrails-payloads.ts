export type FeatureKey =
  | "r29-f06"
  | "r29-f07"
  | "r29-f08"
  | "r29-f09"
  | "r29-f10";

export interface FeatureTabSummary {
  key: FeatureKey;
}

export function buildCreatePayload(
  tab: FeatureTabSummary,
  workspaceId: string,
  name: string,
  status: string,
  primaryValue: string,
  secondaryValue: string,
): Record<string, unknown> {
  const normalizedStatus =
    status.toLowerCase() === "paused" ? "paused" : "active";

  if (tab.key === "r29-f06") {
    const parts = primaryValue
      .split("/")
      .map((p) => p.trim())
      .filter(Boolean);
    const country =
      parts[0] && parts[0].length >= 2 ? parts[0].slice(0, 8) : "US";
    const device =
      parts[1] && parts[1].length >= 1 ? parts[1].slice(0, 32) : "mobile";
    const destMatch = secondaryValue.match(/https?:\/\/[^\s]+/i);
    const destinationUrl = destMatch
      ? destMatch[0]
      : "https://example.com/variant-a";
    return {
      workspaceId,
      ruleName: name,
      status: normalizedStatus === "paused" ? "PAUSED" : "ACTIVE",
      defaultUrl: "https://example.com/default",
      variants: [
        {
          id: "var-a",
          destinationUrl,
          weight: 50,
          countries: [country],
          devices: [device],
        },
        {
          id: "var-b",
          destinationUrl: "https://example.com/variant-b",
          weight: 50,
        },
      ],
    };
  }

  if (tab.key === "r29-f07") {
    const parsedThreshold = Number(primaryValue);
    const blockMinScore =
      !isNaN(parsedThreshold) && isFinite(parsedThreshold)
        ? Math.min(100, Math.max(10, Math.round(parsedThreshold)))
        : 80;
    const challengeMinScore = Math.max(
      1,
      Math.min(blockMinScore - 1, Math.round(blockMinScore * 0.5)),
    );
    return {
      workspaceId,
      policyName: name,
      status: normalizedStatus,
      thresholds: {
        blockMinScore,
        challengeMinScore,
      },
      signals: {
        userAgent: "Mozilla/5.0 (compatible; BitliGuardrails/1.0)",
      },
      metadata: {
        enforcementAction: secondaryValue || "block",
      },
    };
  }

  if (tab.key === "r29-f08") {
    const parsedWindow = Number(secondaryValue);
    const batchWindowMs =
      !isNaN(parsedWindow) && isFinite(parsedWindow)
        ? Math.min(60000, Math.max(50, Math.round(parsedWindow)))
        : 250;
    const rawTarget = (primaryValue || "BOTH").trim().toUpperCase();
    const targetSystem =
      rawTarget === "R07" || rawTarget === "R26" || rawTarget === "BOTH"
        ? rawTarget
        : "BOTH";
    const capabilities =
      targetSystem === "R07"
        ? ["clickstream.read", "r07.telemetry.write"]
        : targetSystem === "R26"
          ? ["clickstream.read", "r26.crm.upsert"]
          : ["clickstream.read", "r07.telemetry.write", "r26.crm.upsert"];
    return {
      workspaceId,
      connectorName: name,
      targetSystem,
      status: normalizedStatus,
      manifest: {
        manifestId:
          "mf-" +
          name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .slice(0, 48),
        abiVersion: "v2",
        capabilities,
        batchWindowMs,
      },
    };
  }

  if (tab.key === "r29-f09") {
    const allowedRelations = ["owner", "admin", "editor", "member", "viewer"];
    const relCandidate = (primaryValue || "editor").trim().toLowerCase();
    const relation = allowedRelations.includes(relCandidate)
      ? relCandidate
      : "editor";
    const decision =
      (secondaryValue || "allow").trim().toLowerCase() === "deny"
        ? "deny"
        : "allow";
    const safeObjectId =
      name
        .toLowerCase()
        .replace(/[^a-z0-9_/-]+/g, "-")
        .slice(0, 96) || "resource-1";
    return {
      workspaceId,
      namespace: "link_policy",
      objectId: safeObjectId,
      relation,
      subjectId: "workspace:" + workspaceId,
      decision,
      status: normalizedStatus === "paused" ? "suspended" : "active",
    };
  }

  const dlpCandidate = (secondaryValue || "redact").trim().toLowerCase();
  const dlpMode =
    dlpCandidate === "block" || dlpCandidate === "audit"
      ? dlpCandidate
      : "redact";
  return {
    workspaceId,
    routeName: name,
    promptSample: primaryValue || "Summarize campaign performance for Q4",
    dlpMode,
    status: normalizedStatus,
  };
}

export function getNextToggleStatus(
  tabKey: FeatureKey,
  currentStatus: string,
): string {
  const normalized = currentStatus.toLowerCase();
  const isCurrentlyActive =
    normalized === "active" ||
    normalized === "enabled" ||
    normalized === "enforcing" ||
    normalized === "synced";

  if (tabKey === "r29-f06") {
    return isCurrentlyActive ? "PAUSED" : "ACTIVE";
  }
  if (tabKey === "r29-f09") {
    return isCurrentlyActive ? "suspended" : "active";
  }
  return isCurrentlyActive ? "paused" : "active";
}
