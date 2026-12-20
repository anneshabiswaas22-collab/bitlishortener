"use client";

import { useState, useEffect, useCallback } from "react";
import {
  AI_RECONCILIATION_ENDPOINTS,
  buildAiReconciliationPatchPayload,
  buildF76CreatePayload,
  buildF77CreatePayload,
  buildF78CreatePayload,
  buildF79CreatePayload,
  buildF80CreatePayload,
  getAiReconciliationNextToggleStatus,
  type Batch16FeatureKey,
  type F76ModelProfile,
  type F76ScoringCadence,
  type F77MeteringTier,
  type F77OveragePolicy,
  type F78LedgerMode,
  type F78ReconciliationSchedule,
  type F79DeploymentMode,
  type F79ModelFamily,
  type F80ApprovalPolicy,
  type F80ExecutionMode,
} from "./ai-reconciliation-payloads";

export interface AiReconciliationClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface AiReconciliationTabConfig {
  key: Batch16FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface AiReconciliationRecord {
  id: string;
  name: string;
  status: string;
  version: number;
  summary: string;
  updatedAt: string | null;
}

interface HttpErrorState {
  status: number | null;
  code: string;
  message: string;
}

const FEATURE_TABS: ReadonlyArray<AiReconciliationTabConfig> = [
  {
    key: "r29-f76",
    code: "R29-F76",
    label: "Predictive Partner Churn & High-Potential Scorer",
    shortLabel: "Churn Scorer",
    endpoint: AI_RECONCILIATION_ENDPOINTS["r29-f76"],
    description:
      "Score partner cohorts for churn risk and expansion propensity using survival, LTV, or hybrid models on configurable cadences.",
    emptySummary: "predictive partner churn and high-potential scorer configs",
  },
  {
    key: "r29-f77",
    code: "R29-F77",
    label: "High-Volume Metered Link Attribution API",
    shortLabel: "Metered API",
    endpoint: AI_RECONCILIATION_ENDPOINTS["r29-f77"],
    description:
      "Manage high-throughput metered attribution API plans with monthly event quotas, rate limits, overage policies, and usage webhooks.",
    emptySummary: "high-volume metered link attribution API plans",
  },
  {
    key: "r29-f78",
    code: "R29-F78",
    label: "Automated Commission Reconciliation & Audit Ledger",
    shortLabel: "Audit Ledger",
    endpoint: AI_RECONCILIATION_ENDPOINTS["r29-f78"],
    description:
      "Run double-entry and immutable commission reconciliation ledgers with tolerance thresholds, retention policies, and discrepancy freezes.",
    emptySummary: "automated commission reconciliation audit ledgers",
  },
  {
    key: "r29-f79",
    code: "R29-F79",
    label: "Open-Weight AI Model Research & Security Suite",
    shortLabel: "Open-Weight AI",
    endpoint: AI_RECONCILIATION_ENDPOINTS["r29-f79"],
    description:
      "Deploy open-weight models for malicious link guard, conversion attribution ML, and partner fraud classification with latency guardrails.",
    emptySummary: "open-weight AI model deployments",
  },
  {
    key: "r29-f80",
    code: "R29-F80",
    label: "Autonomous Natural-Language AI Execution",
    shortLabel: "NL AI Execution",
    endpoint: AI_RECONCILIATION_ENDPOINTS["r29-f80"],
    description:
      "Configure autonomous natural-language execution agents with approval gates, per-run action caps, daily budgets, and full audit trails.",
    emptySummary: "autonomous natural-language AI execution policies",
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(
  obj: Record<string, unknown>,
  keys: ReadonlyArray<string>,
  fallback: string,
): string {
  for (let i = 0; i < keys.length; i += 1) {
    const val = obj[keys[i]];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return fallback;
}

function readNumber(
  obj: Record<string, unknown>,
  keys: ReadonlyArray<string>,
  fallback: number,
): number {
  for (let i = 0; i < keys.length; i += 1) {
    const val = obj[keys[i]];
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === "string" && val.trim().length > 0) {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return fallback;
}

function generateIdempotencyKey(featureCode: string): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return featureCode.toLowerCase() + "-" + crypto.randomUUID();
  }
  const ts = new Date().getTime().toString(36);
  const randA = Math.floor(Math.random() * 1e9).toString(36);
  const randB = Math.floor(Math.random() * 1e9).toString(36);
  return featureCode.toLowerCase() + "-" + ts + "-" + randA + "-" + randB;
}

function normalizeRecord(raw: unknown, index: number): AiReconciliationRecord {
  if (!isRecord(raw)) {
    return {
      id: "record-" + String(index + 1),
      name: "Record #" + String(index + 1),
      status: "active",
      version: 1,
      summary: "",
      updatedAt: null,
    };
  }

  const id = readString(
    raw,
    [
      "id",
      "scorerId",
      "apiPlanId",
      "ledgerId",
      "modelId",
      "agentId",
      "recordId",
    ],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "scorerKey",
      "scorerName",
      "apiPlanKey",
      "apiPlanName",
      "ledgerKey",
      "ledgerName",
      "modelKey",
      "agentKey",
      "agentName",
      "name",
      "title",
    ],
    id,
  );
  const status = readString(raw, ["status", "state"], "active").toLowerCase();
  const version = readNumber(
    raw,
    ["version", "expectedVersion", "revision"],
    1,
  );
  const summary = readString(
    raw,
    [
      "summary",
      "description",
      "modelProfile",
      "scoringCadence",
      "meteringTier",
      "overagePolicy",
      "ledgerMode",
      "reconciliationSchedule",
      "modelFamily",
      "deploymentMode",
      "executionMode",
      "approvalPolicy",
    ],
    "",
  );
  const updatedAtRaw = readString(
    raw,
    ["updatedAt", "updated_at", "modifiedAt", "createdAt", "created_at"],
    "",
  );

  return {
    id,
    name,
    status,
    version,
    summary,
    updatedAt: updatedAtRaw.length > 0 ? updatedAtRaw : null,
  };
}

function extractRecordsAndHealth(payload: unknown): {
  records: AiReconciliationRecord[];
  health: HealthState;
} {
  if (Array.isArray(payload)) {
    return {
      records: payload.map((item, idx) => normalizeRecord(item, idx)),
      health: "healthy",
    };
  }

  if (!isRecord(payload)) {
    return { records: [], health: "healthy" };
  }

  let health: HealthState = "healthy";
  if (payload.degraded === true) {
    health = "degraded";
  } else if (typeof payload.health === "string") {
    const normalizedHealth = payload.health.toLowerCase();
    if (normalizedHealth === "degraded" || normalizedHealth === "unhealthy") {
      health = "degraded";
    } else if (normalizedHealth === "healthy" || normalizedHealth === "ok") {
      health = "healthy";
    }
  } else if (isRecord(payload.health)) {
    if (
      payload.health.degraded === true ||
      payload.health.status === "degraded" ||
      payload.health.status === "unhealthy"
    ) {
      health = "degraded";
    }
  } else if (
    typeof payload.serviceStatus === "string" &&
    payload.serviceStatus.toLowerCase() === "degraded"
  ) {
    health = "degraded";
  }

  const candidateKeys = [
    "items",
    "data",
    "records",
    "scorers",
    "plans",
    "ledgers",
    "models",
    "agents",
    "entries",
  ];
  let list: unknown[] = [];

  for (let i = 0; i < candidateKeys.length; i += 1) {
    const val = payload[candidateKeys[i]];
    if (Array.isArray(val)) {
      list = val;
      break;
    }
  }

  return {
    records: list.map((item, idx) => normalizeRecord(item, idx)),
    health,
  };
}

function formatHttpError(
  status: number | null,
  body: unknown,
  fallbackMessage: string,
): HttpErrorState {
  let serverMessage = "";
  let serverCode = status !== null ? "HTTP_" + String(status) : "NETWORK_ERROR";

  if (isRecord(body)) {
    if (typeof body.error === "string") {
      serverMessage = body.error;
    } else if (isRecord(body.error)) {
      if (typeof body.error.message === "string") {
        serverMessage = body.error.message;
      }
      if (typeof body.error.code === "string") {
        serverCode = body.error.code;
      }
    } else if (typeof body.message === "string") {
      serverMessage = body.message;
    }
    if (typeof body.code === "string") {
      serverCode = body.code;
    }
  }

  if (status === 401) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Authentication required (401). Please sign in to manage AI reconciliation resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this AI reconciliation operation.",
    };
  }
  if (status === 409) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Version conflict (409). This record was modified elsewhere; refresh and try again.",
    };
  }
  if (status === 422) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Validation failed (422). Check the submitted fields and schema constraints.",
    };
  }
  if (status === 429) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Rate limit exceeded (429). Please wait briefly before retrying.",
    };
  }
  if (status === 503) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Service temporarily degraded or unavailable (503). AI reconciliation is running in fallback mode.",
    };
  }

  return {
    status,
    code: serverCode,
    message: serverMessage || fallbackMessage,
  };
}

function formatTimestamp(iso: string | null): string {
  if (!iso) {
    return "Just now";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString();
}

export function AiReconciliationClient({
  workspaceSlug,
  workspaceId,
}: AiReconciliationClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch16FeatureKey>("r29-f76");
  const [records, setRecords] = useState<AiReconciliationRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F76: Predictive Partner Churn & High-Potential Scorer
  const [f76ScorerKey, setF76ScorerKey] = useState<string>("");
  const [f76ScorerName, setF76ScorerName] = useState<string>("");
  const [f76ModelProfile, setF76ModelProfile] =
    useState<F76ModelProfile>("churn_survival");
  const [f76ScoringCadence, setF76ScoringCadence] =
    useState<F76ScoringCadence>("daily");
  const [f76ChurnRiskThresholdPct, setF76ChurnRiskThresholdPct] =
    useState<string>("65");
  const [f76LookbackDays, setF76LookbackDays] = useState<string>("90");
  const [f76AutoFlagHighPotential, setF76AutoFlagHighPotential] =
    useState<boolean>(true);

  // F77: High-Volume Metered Link Attribution API
  const [f77ApiPlanKey, setF77ApiPlanKey] = useState<string>("");
  const [f77ApiPlanName, setF77ApiPlanName] = useState<string>("");
  const [f77MeteringTier, setF77MeteringTier] =
    useState<F77MeteringTier>("growth");
  const [f77OveragePolicy, setF77OveragePolicy] =
    useState<F77OveragePolicy>("pay_as_you_go");
  const [f77MonthlyQuotaEvents, setF77MonthlyQuotaEvents] =
    useState<string>("1000000");
  const [f77RateLimitPerSecond, setF77RateLimitPerSecond] =
    useState<string>("500");
  const [f77EmitUsageWebhooks, setF77EmitUsageWebhooks] =
    useState<boolean>(true);

  // F78: Automated Commission Reconciliation & Audit Ledger
  const [f78LedgerKey, setF78LedgerKey] = useState<string>("");
  const [f78LedgerName, setF78LedgerName] = useState<string>("");
  const [f78LedgerMode, setF78LedgerMode] =
    useState<F78LedgerMode>("double_entry");
  const [f78ReconciliationSchedule, setF78ReconciliationSchedule] =
    useState<F78ReconciliationSchedule>("daily");
  const [f78ToleranceCents, setF78ToleranceCents] = useState<string>("5");
  const [f78RetentionDays, setF78RetentionDays] = useState<string>("2555");
  const [f78AutoFreezeDiscrepancies, setF78AutoFreezeDiscrepancies] =
    useState<boolean>(true);

  // F79: Open-Weight AI Model Research & Security Suite
  const [f79ModelKey, setF79ModelKey] = useState<string>("");
  const [f79ModelVersion, setF79ModelVersion] = useState<string>("");
  const [f79ModelFamily, setF79ModelFamily] = useState<F79ModelFamily>(
    "malicious_link_guard",
  );
  const [f79DeploymentMode, setF79DeploymentMode] =
    useState<F79DeploymentMode>("self_hosted_gpu");
  const [f79ConfidenceThresholdPct, setF79ConfidenceThresholdPct] =
    useState<string>("85");
  const [f79MaxLatencyMs, setF79MaxLatencyMs] = useState<string>("50");
  const [f79ShadowModeEnabled, setF79ShadowModeEnabled] =
    useState<boolean>(true);

  // F80: Autonomous Natural-Language AI Execution
  const [f80AgentKey, setF80AgentKey] = useState<string>("");
  const [f80AgentName, setF80AgentName] = useState<string>("");
  const [f80ExecutionMode, setF80ExecutionMode] =
    useState<F80ExecutionMode>("confirm_required");
  const [f80ApprovalPolicy, setF80ApprovalPolicy] =
    useState<F80ApprovalPolicy>("manager_review");
  const [f80MaxActionsPerRun, setF80MaxActionsPerRun] = useState<string>("10");
  const [f80DailyBudgetUsd, setF80DailyBudgetUsd] = useState<string>("250");
  const [f80RequireAuditTrail, setF80RequireAuditTrail] =
    useState<boolean>(true);

  let activeTab: AiReconciliationTabConfig = FEATURE_TABS[0];
  for (let i = 0; i < FEATURE_TABS.length; i += 1) {
    if (FEATURE_TABS[i].key === activeKey) {
      activeTab = FEATURE_TABS[i];
      break;
    }
  }

  const fetchRecords = useCallback(async () => {
    setLoading(true);
    setErrorState(null);

    const url =
      activeTab.endpoint +
      "?workspaceId=" +
      encodeURIComponent(resolvedWorkspaceId);

    try {
      const response = await fetch(url, {
        method: "GET",
        credentials: "include",
        headers: {
          Accept: "application/json",
        },
      });

      let body: unknown = null;
      try {
        body = await response.json();
      } catch (_parseErr) {
        body = null;
      }

      if (!response.ok) {
        if (response.status === 503) {
          setHealth("degraded");
        }
        setRecords([]);
        setErrorState(
          formatHttpError(
            response.status,
            body,
            "Failed to load " + activeTab.label + " records.",
          ),
        );
        return;
      }

      const parsed = extractRecordsAndHealth(body);
      setRecords(parsed.records);
      setHealth(parsed.health);
    } catch (_networkErr) {
      setHealth("degraded");
      setRecords([]);
      setErrorState(
        formatHttpError(
          null,
          null,
          "Network error while contacting " + activeTab.label + " service.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [activeTab.endpoint, activeTab.label, resolvedWorkspaceId]);

  useEffect(() => {
    setCustomIdempotencyKey("");
    setSuccessMessage(null);
    void fetchRecords();
  }, [fetchRecords]);

  const handleCreate = useCallback(async () => {
    let payload: unknown;
    let displayLabel = "";

    if (activeTab.key === "r29-f76") {
      if (
        f76ScorerKey.trim().length === 0 ||
        f76ScorerName.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a scorer key and a scorer name before creating.",
        });
        return;
      }
      const built = buildF76CreatePayload({
        workspaceId: resolvedWorkspaceId,
        scorerKey: f76ScorerKey,
        scorerName: f76ScorerName,
        modelProfile: f76ModelProfile,
        scoringCadence: f76ScoringCadence,
        churnRiskThresholdPct: f76ChurnRiskThresholdPct,
        lookbackDays: f76LookbackDays,
        autoFlagHighPotential: f76AutoFlagHighPotential,
      });
      payload = built;
      displayLabel = built.scorerKey;
    } else if (activeTab.key === "r29-f77") {
      if (
        f77ApiPlanKey.trim().length === 0 ||
        f77ApiPlanName.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both an API plan key and an API plan name before creating.",
        });
        return;
      }
      const built = buildF77CreatePayload({
        workspaceId: resolvedWorkspaceId,
        apiPlanKey: f77ApiPlanKey,
        apiPlanName: f77ApiPlanName,
        meteringTier: f77MeteringTier,
        overagePolicy: f77OveragePolicy,
        monthlyQuotaEvents: f77MonthlyQuotaEvents,
        rateLimitPerSecond: f77RateLimitPerSecond,
        emitUsageWebhooks: f77EmitUsageWebhooks,
      });
      payload = built;
      displayLabel = built.apiPlanKey;
    } else if (activeTab.key === "r29-f78") {
      if (
        f78LedgerKey.trim().length === 0 ||
        f78LedgerName.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a ledger key and a ledger name before creating.",
        });
        return;
      }
      const built = buildF78CreatePayload({
        workspaceId: resolvedWorkspaceId,
        ledgerKey: f78LedgerKey,
        ledgerName: f78LedgerName,
        ledgerMode: f78LedgerMode,
        reconciliationSchedule: f78ReconciliationSchedule,
        toleranceCents: f78ToleranceCents,
        retentionDays: f78RetentionDays,
        autoFreezeDiscrepancies: f78AutoFreezeDiscrepancies,
      });
      payload = built;
      displayLabel = built.ledgerKey;
    } else if (activeTab.key === "r29-f79") {
      if (
        f79ModelKey.trim().length === 0 ||
        f79ModelVersion.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a model key and a model version before creating.",
        });
        return;
      }
      const built = buildF79CreatePayload({
        workspaceId: resolvedWorkspaceId,
        modelKey: f79ModelKey,
        modelVersion: f79ModelVersion,
        modelFamily: f79ModelFamily,
        deploymentMode: f79DeploymentMode,
        confidenceThresholdPct: f79ConfidenceThresholdPct,
        maxLatencyMs: f79MaxLatencyMs,
        shadowModeEnabled: f79ShadowModeEnabled,
      });
      payload = built;
      displayLabel = built.modelKey;
    } else {
      if (f80AgentKey.trim().length === 0 || f80AgentName.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both an agent key and an agent name before creating.",
        });
        return;
      }
      const built = buildF80CreatePayload({
        workspaceId: resolvedWorkspaceId,
        agentKey: f80AgentKey,
        agentName: f80AgentName,
        executionMode: f80ExecutionMode,
        approvalPolicy: f80ApprovalPolicy,
        maxActionsPerRun: f80MaxActionsPerRun,
        dailyBudgetUsd: f80DailyBudgetUsd,
        requireAuditTrail: f80RequireAuditTrail,
      });
      payload = built;
      displayLabel = built.agentKey;
    }

    const idempotencyKey =
      customIdempotencyKey.trim().length > 0
        ? customIdempotencyKey.trim()
        : generateIdempotencyKey(activeTab.code);

    setCreating(true);
    setErrorState(null);
    setSuccessMessage(null);

    try {
      const response = await fetch(activeTab.endpoint, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(payload),
      });

      let body: unknown = null;
      try {
        body = await response.json();
      } catch (_parseErr) {
        body = null;
      }

      if (!response.ok) {
        if (response.status === 503) {
          setHealth("degraded");
        }
        setErrorState(
          formatHttpError(
            response.status,
            body,
            "Failed to create " + activeTab.label + " record.",
          ),
        );
        return;
      }

      setCustomIdempotencyKey("");
      if (activeTab.key === "r29-f76") {
        setF76ScorerKey("");
        setF76ScorerName("");
      } else if (activeTab.key === "r29-f77") {
        setF77ApiPlanKey("");
        setF77ApiPlanName("");
      } else if (activeTab.key === "r29-f78") {
        setF78LedgerKey("");
        setF78LedgerName("");
      } else if (activeTab.key === "r29-f79") {
        setF79ModelKey("");
        setF79ModelVersion("");
      } else {
        setF80AgentKey("");
        setF80AgentName("");
      }

      setSuccessMessage(
        "Created " + activeTab.code + ' record "' + displayLabel + '".',
      );
      await fetchRecords();
    } catch (_networkErr) {
      setHealth("degraded");
      setErrorState(
        formatHttpError(
          null,
          null,
          "Network error while creating " + activeTab.label + " record.",
        ),
      );
    } finally {
      setCreating(false);
    }
  }, [
    activeTab.code,
    activeTab.endpoint,
    activeTab.key,
    activeTab.label,
    customIdempotencyKey,
    f76AutoFlagHighPotential,
    f76ChurnRiskThresholdPct,
    f76LookbackDays,
    f76ModelProfile,
    f76ScorerKey,
    f76ScorerName,
    f76ScoringCadence,
    f77ApiPlanKey,
    f77ApiPlanName,
    f77EmitUsageWebhooks,
    f77MeteringTier,
    f77MonthlyQuotaEvents,
    f77OveragePolicy,
    f77RateLimitPerSecond,
    f78AutoFreezeDiscrepancies,
    f78LedgerKey,
    f78LedgerMode,
    f78LedgerName,
    f78ReconciliationSchedule,
    f78RetentionDays,
    f78ToleranceCents,
    f79ConfidenceThresholdPct,
    f79DeploymentMode,
    f79MaxLatencyMs,
    f79ModelFamily,
    f79ModelKey,
    f79ModelVersion,
    f79ShadowModeEnabled,
    f80AgentKey,
    f80AgentName,
    f80ApprovalPolicy,
    f80DailyBudgetUsd,
    f80ExecutionMode,
    f80MaxActionsPerRun,
    f80RequireAuditTrail,
    fetchRecords,
    resolvedWorkspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: AiReconciliationRecord) => {
      const nextStatus = getAiReconciliationNextToggleStatus(record.status);
      const patchPayload = buildAiReconciliationPatchPayload(
        record.id,
        record.version,
        nextStatus,
        resolvedWorkspaceId,
      );

      setMutatingId(record.id);
      setErrorState(null);
      setSuccessMessage(null);

      try {
        const response = await fetch(activeTab.endpoint, {
          method: "PATCH",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(patchPayload),
        });

        let body: unknown = null;
        try {
          body = await response.json();
        } catch (_parseErr) {
          body = null;
        }

        if (!response.ok) {
          if (response.status === 503) {
            setHealth("degraded");
          }
          setErrorState(
            formatHttpError(
              response.status,
              body,
              "Failed to update " + activeTab.label + " record status.",
            ),
          );
          return;
        }

        setSuccessMessage(
          'Updated "' +
            record.name +
            '" to ' +
            nextStatus +
            " (expectedVersion v" +
            String(record.version) +
            ").",
        );
        await fetchRecords();
      } catch (_networkErr) {
        setHealth("degraded");
        setErrorState(
          formatHttpError(
            null,
            null,
            "Network error while updating " + activeTab.label + " record.",
          ),
        );
      } finally {
        setMutatingId(null);
      }
    },
    [activeTab.endpoint, activeTab.label, fetchRecords, resolvedWorkspaceId],
  );

  const handleDelete = useCallback(
    async (record: AiReconciliationRecord) => {
      setMutatingId(record.id);
      setErrorState(null);
      setSuccessMessage(null);

      const url =
        activeTab.endpoint +
        "?id=" +
        encodeURIComponent(record.id) +
        "&workspaceId=" +
        encodeURIComponent(resolvedWorkspaceId) +
        "&expectedVersion=" +
        encodeURIComponent(String(record.version));

      try {
        const response = await fetch(url, {
          method: "DELETE",
          credentials: "include",
          headers: {
            Accept: "application/json",
          },
        });

        let body: unknown = null;
        try {
          body = await response.json();
        } catch (_parseErr) {
          body = null;
        }

        if (!response.ok) {
          if (response.status === 503) {
            setHealth("degraded");
          }
          setErrorState(
            formatHttpError(
              response.status,
              body,
              "Failed to delete " + activeTab.label + " record.",
            ),
          );
          return;
        }

        setSuccessMessage('Deleted "' + record.name + '".');
        await fetchRecords();
      } catch (_networkErr) {
        setHealth("degraded");
        setErrorState(
          formatHttpError(
            null,
            null,
            "Network error while deleting " + activeTab.label + " record.",
          ),
        );
      } finally {
        setMutatingId(null);
      }
    },
    [activeTab.endpoint, activeTab.label, fetchRecords, resolvedWorkspaceId],
  );

  const healthBadgeClass =
    health === "healthy"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
      : health === "degraded"
        ? "bg-amber-50 text-amber-800 ring-amber-200"
        : "bg-neutral-100 text-neutral-600 ring-neutral-200";

  return (
    <div className="space-y-6">
      {/* Feature Tab Navigation */}
      <div
        role="tablist"
        aria-label="AI Reconciliation Modules"
        className="flex flex-wrap items-center gap-2 border-b border-neutral-200 pb-3"
      >
        {FEATURE_TABS.map((tab) => {
          const isActive = tab.key === activeKey;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveKey(tab.key)}
              className={
                "rounded-md px-3.5 py-2 text-sm font-medium transition-colors " +
                (isActive
                  ? "bg-neutral-900 text-white shadow-sm"
                  : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200")
              }
            >
              <span className="mr-1.5 text-xs opacity-75">{tab.code}</span>
              {tab.shortLabel}
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-2">
          <span
            className={
              "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset " +
              healthBadgeClass
            }
          >
            {health === "healthy"
              ? "Service Healthy"
              : health === "degraded"
                ? "Service Degraded"
                : "Checking Health"}
          </span>
          <button
            type="button"
            onClick={() => void fetchRecords()}
            disabled={loading}
            className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {/* Active Tab Header */}
      <div className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-neutral-900">
              {activeTab.code}: {activeTab.label}
            </h2>
            <p className="text-sm text-neutral-600">{activeTab.description}</p>
          </div>
          <code className="break-all rounded bg-neutral-100 px-2 py-1 text-xs text-neutral-700">
            {activeTab.endpoint}
          </code>
        </div>
      </div>

      {/* Alerts */}
      {errorState && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <p className="font-medium">
            {errorState.code}: {errorState.message}
          </p>
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <p className="font-medium">{successMessage}</p>
        </div>
      )}

      {/* Create Form */}
      <div className="rounded-lg border border-neutral-200 bg-white p-5 shadow-sm">
        <h3 className="mb-4 text-base font-semibold text-neutral-900">
          Create {activeTab.label} Record
        </h3>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCreate();
          }}
          className="space-y-4"
        >
          {activeTab.key === "r29-f76" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f76-scorer-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Scorer Key
                </label>
                <input
                  id="f76-scorer-key"
                  type="text"
                  value={f76ScorerKey}
                  onChange={(e) => setF76ScorerKey(e.target.value)}
                  placeholder="partner-churn-v1"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f76-scorer-name"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Scorer Name
                </label>
                <input
                  id="f76-scorer-name"
                  type="text"
                  value={f76ScorerName}
                  onChange={(e) => setF76ScorerName(e.target.value)}
                  placeholder="Q4 Partner Churn Predictor"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f76-model-profile"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Model Profile
                </label>
                <select
                  id="f76-model-profile"
                  value={f76ModelProfile}
                  onChange={(e) =>
                    setF76ModelProfile(e.target.value as F76ModelProfile)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="churn_survival">churn_survival</option>
                  <option value="expansion_propensity">
                    expansion_propensity
                  </option>
                  <option value="hybrid_ltv">hybrid_ltv</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f76-scoring-cadence"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Scoring Cadence
                </label>
                <select
                  id="f76-scoring-cadence"
                  value={f76ScoringCadence}
                  onChange={(e) =>
                    setF76ScoringCadence(e.target.value as F76ScoringCadence)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="daily">daily</option>
                  <option value="weekly">weekly</option>
                  <option value="real_time">real_time</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f76-churn-threshold"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Churn Risk Threshold (%, 1-100)
                </label>
                <input
                  id="f76-churn-threshold"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={f76ChurnRiskThresholdPct}
                  onChange={(e) => setF76ChurnRiskThresholdPct(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f76-lookback-days"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Lookback Days (7-730)
                </label>
                <input
                  id="f76-lookback-days"
                  type="number"
                  min={7}
                  max={730}
                  step={1}
                  value={f76LookbackDays}
                  onChange={(e) => setF76LookbackDays(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f76-auto-flag"
                    type="checkbox"
                    checked={f76AutoFlagHighPotential}
                    onChange={(e) =>
                      setF76AutoFlagHighPotential(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Auto-Flag High-Potential Partners
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f77" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f77-plan-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  API Plan Key
                </label>
                <input
                  id="f77-plan-key"
                  type="text"
                  value={f77ApiPlanKey}
                  onChange={(e) => setF77ApiPlanKey(e.target.value)}
                  placeholder="metered-growth-1m"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f77-plan-name"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  API Plan Name
                </label>
                <input
                  id="f77-plan-name"
                  type="text"
                  value={f77ApiPlanName}
                  onChange={(e) => setF77ApiPlanName(e.target.value)}
                  placeholder="Growth 1M Events/Mo"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f77-metering-tier"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Metering Tier
                </label>
                <select
                  id="f77-metering-tier"
                  value={f77MeteringTier}
                  onChange={(e) =>
                    setF77MeteringTier(e.target.value as F77MeteringTier)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="starter">starter</option>
                  <option value="growth">growth</option>
                  <option value="enterprise">enterprise</option>
                  <option value="dedicated">dedicated</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f77-overage-policy"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Overage Policy
                </label>
                <select
                  id="f77-overage-policy"
                  value={f77OveragePolicy}
                  onChange={(e) =>
                    setF77OveragePolicy(e.target.value as F77OveragePolicy)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="pay_as_you_go">pay_as_you_go</option>
                  <option value="soft_throttle">soft_throttle</option>
                  <option value="hard_cap">hard_cap</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f77-monthly-quota"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Monthly Quota (Events)
                </label>
                <input
                  id="f77-monthly-quota"
                  type="number"
                  min={1000}
                  max={1000000000}
                  step={1000}
                  value={f77MonthlyQuotaEvents}
                  onChange={(e) => setF77MonthlyQuotaEvents(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f77-rate-limit"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Rate Limit (req/s)
                </label>
                <input
                  id="f77-rate-limit"
                  type="number"
                  min={1}
                  max={100000}
                  step={10}
                  value={f77RateLimitPerSecond}
                  onChange={(e) => setF77RateLimitPerSecond(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f77-usage-webhooks"
                    type="checkbox"
                    checked={f77EmitUsageWebhooks}
                    onChange={(e) => setF77EmitUsageWebhooks(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Emit Usage Threshold Webhooks
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f78" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f78-ledger-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Ledger Key
                </label>
                <input
                  id="f78-ledger-key"
                  type="text"
                  value={f78LedgerKey}
                  onChange={(e) => setF78LedgerKey(e.target.value)}
                  placeholder="commission-ledger-us"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f78-ledger-name"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Ledger Name
                </label>
                <input
                  id="f78-ledger-name"
                  type="text"
                  value={f78LedgerName}
                  onChange={(e) => setF78LedgerName(e.target.value)}
                  placeholder="Primary Commission Audit Ledger"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f78-ledger-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Ledger Mode
                </label>
                <select
                  id="f78-ledger-mode"
                  value={f78LedgerMode}
                  onChange={(e) =>
                    setF78LedgerMode(e.target.value as F78LedgerMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="double_entry">double_entry</option>
                  <option value="immutable_append">immutable_append</option>
                  <option value="shadow_audit">shadow_audit</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f78-recon-schedule"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Reconciliation Schedule
                </label>
                <select
                  id="f78-recon-schedule"
                  value={f78ReconciliationSchedule}
                  onChange={(e) =>
                    setF78ReconciliationSchedule(
                      e.target.value as F78ReconciliationSchedule,
                    )
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="hourly">hourly</option>
                  <option value="daily">daily</option>
                  <option value="weekly">weekly</option>
                  <option value="monthly_close">monthly_close</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f78-tolerance-cents"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Tolerance (Cents)
                </label>
                <input
                  id="f78-tolerance-cents"
                  type="number"
                  min={0}
                  max={100000}
                  step={1}
                  value={f78ToleranceCents}
                  onChange={(e) => setF78ToleranceCents(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f78-retention-days"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Retention Days (30-3650)
                </label>
                <input
                  id="f78-retention-days"
                  type="number"
                  min={30}
                  max={3650}
                  step={1}
                  value={f78RetentionDays}
                  onChange={(e) => setF78RetentionDays(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f78-auto-freeze"
                    type="checkbox"
                    checked={f78AutoFreezeDiscrepancies}
                    onChange={(e) =>
                      setF78AutoFreezeDiscrepancies(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Auto-Freeze Payouts on Discrepancy
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f79" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f79-model-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Model Key
                </label>
                <input
                  id="f79-model-key"
                  type="text"
                  value={f79ModelKey}
                  onChange={(e) => setF79ModelKey(e.target.value)}
                  placeholder="link-guard-ow-7b"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f79-model-version"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Model Version
                </label>
                <input
                  id="f79-model-version"
                  type="text"
                  value={f79ModelVersion}
                  onChange={(e) => setF79ModelVersion(e.target.value)}
                  placeholder="v1.4.0-q4"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f79-model-family"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Model Family
                </label>
                <select
                  id="f79-model-family"
                  value={f79ModelFamily}
                  onChange={(e) =>
                    setF79ModelFamily(e.target.value as F79ModelFamily)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="malicious_link_guard">
                    malicious_link_guard
                  </option>
                  <option value="conversion_attribution_ml">
                    conversion_attribution_ml
                  </option>
                  <option value="partner_fraud_classifier">
                    partner_fraud_classifier
                  </option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f79-deployment-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Deployment Mode
                </label>
                <select
                  id="f79-deployment-mode"
                  value={f79DeploymentMode}
                  onChange={(e) =>
                    setF79DeploymentMode(e.target.value as F79DeploymentMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="self_hosted_gpu">self_hosted_gpu</option>
                  <option value="quantized_edge">quantized_edge</option>
                  <option value="isolated_sandbox">isolated_sandbox</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f79-confidence-pct"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Confidence Threshold (%, 1-100)
                </label>
                <input
                  id="f79-confidence-pct"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={f79ConfidenceThresholdPct}
                  onChange={(e) => setF79ConfidenceThresholdPct(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f79-max-latency"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Max Latency (ms, 5-5000)
                </label>
                <input
                  id="f79-max-latency"
                  type="number"
                  min={5}
                  max={5000}
                  step={5}
                  value={f79MaxLatencyMs}
                  onChange={(e) => setF79MaxLatencyMs(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f79-shadow-mode"
                    type="checkbox"
                    checked={f79ShadowModeEnabled}
                    onChange={(e) => setF79ShadowModeEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Enable Shadow Evaluation Mode
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f80" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f80-agent-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Agent Key
                </label>
                <input
                  id="f80-agent-key"
                  type="text"
                  value={f80AgentKey}
                  onChange={(e) => setF80AgentKey(e.target.value)}
                  placeholder="nl-ops-agent-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f80-agent-name"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Agent Name
                </label>
                <input
                  id="f80-agent-name"
                  type="text"
                  value={f80AgentName}
                  onChange={(e) => setF80AgentName(e.target.value)}
                  placeholder="Partner Ops NL Executor"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f80-execution-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Execution Mode
                </label>
                <select
                  id="f80-execution-mode"
                  value={f80ExecutionMode}
                  onChange={(e) =>
                    setF80ExecutionMode(e.target.value as F80ExecutionMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="confirm_required">confirm_required</option>
                  <option value="dry_run">dry_run</option>
                  <option value="autonomous">autonomous</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f80-approval-policy"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Approval Policy
                </label>
                <select
                  id="f80-approval-policy"
                  value={f80ApprovalPolicy}
                  onChange={(e) =>
                    setF80ApprovalPolicy(e.target.value as F80ApprovalPolicy)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="manager_review">manager_review</option>
                  <option value="dual_custody">dual_custody</option>
                  <option value="none">none</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f80-max-actions"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Max Actions / Run (1-100)
                </label>
                <input
                  id="f80-max-actions"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={f80MaxActionsPerRun}
                  onChange={(e) => setF80MaxActionsPerRun(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f80-daily-budget"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Daily Budget (USD)
                </label>
                <input
                  id="f80-daily-budget"
                  type="number"
                  min={0}
                  max={100000}
                  step={10}
                  value={f80DailyBudgetUsd}
                  onChange={(e) => setF80DailyBudgetUsd(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f80-audit-trail"
                    type="checkbox"
                    checked={f80RequireAuditTrail}
                    onChange={(e) => setF80RequireAuditTrail(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Require Immutable Audit Trail
                </label>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <label
                htmlFor="air-idempotency-key"
                className="mb-1 block text-xs font-medium text-neutral-600"
              >
                Optional Idempotency-Key
              </label>
              <input
                id="air-idempotency-key"
                type="text"
                value={customIdempotencyKey}
                onChange={(e) => setCustomIdempotencyKey(e.target.value)}
                placeholder="Auto-generated UUID if left blank"
                className="w-full rounded-md border border-neutral-300 px-3 py-2 text-xs focus:border-neutral-900 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={creating}
              className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {creating ? "Creating..." : "Create " + activeTab.label}
            </button>
          </div>
        </form>
      </div>

      {/* Records List */}
      <div className="rounded-lg border border-neutral-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3">
          <h3 className="text-base font-semibold text-neutral-900">
            {activeTab.label} Records ({records.length})
          </h3>
        </div>

        {loading ? (
          <div className="px-5 py-10 text-center text-sm text-neutral-500">
            Loading {activeTab.label} records...
          </div>
        ) : records.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-neutral-500">
            No records found for {activeTab.emptySummary}. Use the form above to
            create one.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-neutral-200 text-left text-sm">
              <thead className="bg-neutral-50 text-xs uppercase tracking-wider text-neutral-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Name / Key</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Version</th>
                  <th className="px-5 py-3 font-medium">Summary</th>
                  <th className="px-5 py-3 font-medium">Updated</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 bg-white">
                {records.map((record) => {
                  const isBusy = mutatingId === record.id;
                  const nextStatus = getAiReconciliationNextToggleStatus(
                    record.status,
                  );
                  return (
                    <tr key={record.id} className="hover:bg-neutral-50">
                      <td className="whitespace-nowrap px-5 py-3 font-medium text-neutral-900">
                        <div>{record.name}</div>
                        <div className="text-xs font-normal text-neutral-400">
                          {record.id}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3">
                        <span
                          className={
                            "inline-flex rounded-full px-2 py-0.5 text-xs font-medium " +
                            (record.status === "paused" ||
                            record.status === "disabled" ||
                            record.status === "degraded"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800")
                          }
                        >
                          {record.status}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-neutral-600">
                        v{record.version}
                      </td>
                      <td className="max-w-xs truncate px-5 py-3 text-neutral-600">
                        {record.summary || "—"}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-xs text-neutral-500">
                        {formatTimestamp(record.updatedAt)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleStatus(record)}
                            className="rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isBusy ? "Updating..." : "Set " + nextStatus}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDelete(record)}
                            className="rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isBusy ? "..." : "Delete"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
