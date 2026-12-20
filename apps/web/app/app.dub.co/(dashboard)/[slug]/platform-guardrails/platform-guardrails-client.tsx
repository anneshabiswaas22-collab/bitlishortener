"use client";

import { useState, useEffect, useCallback } from "react";
import {
  buildCreatePayload,
  getNextToggleStatus,
  type FeatureKey,
} from "./guardrails-payloads";

export interface PlatformGuardrailsClientProps {
  workspaceId: string;
  workspaceSlug: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface FeatureTabConfig {
  key: FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  defaultNamePlaceholder: string;
  defaultConfigSummary: string;
  primaryFieldLabel: string;
  primaryFieldPlaceholder: string;
  defaultPrimaryValue: string;
  secondaryFieldLabel: string;
  secondaryFieldPlaceholder: string;
  defaultSecondaryValue: string;
}

interface GuardrailRecord {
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

const FEATURE_TABS: ReadonlyArray<FeatureTabConfig> = [
  {
    key: "r29-f06",
    code: "R29-F06",
    label: "Geo/Device/A-B Routing",
    shortLabel: "Geo/Device/A-B",
    endpoint: "/api/v2/bitlishortener/geo-device-a-b-split-link-routing",
    description:
      "Configure geo-targeted, device-aware, and weighted A/B split link routing rules.",
    defaultNamePlaceholder: "US Mobile 50/50 Split",
    defaultConfigSummary: "Geo/device targeting and weighted split routing",
    primaryFieldLabel: "Target Region / Device",
    primaryFieldPlaceholder: "US,CA / mobile",
    defaultPrimaryValue: "US / mobile",
    secondaryFieldLabel: "Split Ratio / Destination",
    secondaryFieldPlaceholder: "50:50 -> https://example.com/v2",
    defaultSecondaryValue: "50:50",
  },
  {
    key: "r29-f07",
    code: "R29-F07",
    label: "Bot-Click & Fraud Filter",
    shortLabel: "Bot & Fraud",
    endpoint: "/api/v2/bitlishortener/bot-click-fraud-filtering-engine",
    description:
      "Manage automated bot-click scoring thresholds, ASN blocks, and click-fraud mitigation rules.",
    defaultNamePlaceholder: "Strict Headless Bot Block",
    defaultConfigSummary: "Bot signature scoring and click-fraud suppression",
    primaryFieldLabel: "Risk Threshold (0-100)",
    primaryFieldPlaceholder: "80",
    defaultPrimaryValue: "80",
    secondaryFieldLabel: "Enforcement Action",
    secondaryFieldPlaceholder: "block | challenge | tag",
    defaultSecondaryValue: "block",
  },
  {
    key: "r29-f08",
    code: "R29-F08",
    label: "Clickstream Sync (R07/R26)",
    shortLabel: "Clickstream Sync",
    endpoint: "/api/v2/bitlishortener/real-time-clickstream-sync-to-r07-r26",
    description:
      "Control real-time clickstream event fan-out pipelines synced to R07 analytics and R26 telemetry.",
    defaultNamePlaceholder: "R07/R26 Real-Time Stream",
    defaultConfigSummary: "Real-time clickstream delivery to R07 and R26 sinks",
    primaryFieldLabel: "Target System (R07 | R26 | BOTH)",
    primaryFieldPlaceholder: "BOTH",
    defaultPrimaryValue: "BOTH",
    secondaryFieldLabel: "Batch Window (ms)",
    secondaryFieldPlaceholder: "250",
    defaultSecondaryValue: "250",
  },
  {
    key: "r29-f09",
    code: "R29-F09",
    label: "ReBAC & Tenant Isolation",
    shortLabel: "ReBAC & Isolation",
    endpoint: "/api/v2/bitlishortener/r22-authzed-rebac-tenant-isolation",
    description:
      "Enforce R22 AuthZed relationship-based access control and strict workspace tenant isolation policies.",
    defaultNamePlaceholder: "link_workspace_guard",
    defaultConfigSummary: "AuthZed ReBAC relation checks and tenant boundaries",
    primaryFieldLabel: "Relation (owner | admin | editor | member | viewer)",
    primaryFieldPlaceholder: "editor",
    defaultPrimaryValue: "editor",
    secondaryFieldLabel: "Decision (allow | deny)",
    secondaryFieldPlaceholder: "allow",
    defaultSecondaryValue: "allow",
  },
  {
    key: "r29-f10",
    code: "R29-F10",
    label: "AI Router & DLP Guardrails",
    shortLabel: "AI Router & DLP",
    endpoint: "/api/v2/bitlishortener/r38-unified-ai-router-dlp-guardrails",
    description:
      "Govern R38 unified AI model routing, prompt/response DLP redaction, and egress safety policies.",
    defaultNamePlaceholder: "PII Redaction & Primary Route",
    defaultConfigSummary: "Unified AI routing with inline DLP inspection",
    primaryFieldLabel: "Prompt Sample",
    primaryFieldPlaceholder: "Summarize campaign performance for Q4",
    defaultPrimaryValue: "Summarize campaign performance for Q4",
    secondaryFieldLabel: "DLP Mode (redact | block | audit)",
    secondaryFieldPlaceholder: "redact",
    defaultSecondaryValue: "redact",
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
    if (typeof val === "number" && !isNaN(val) && isFinite(val)) {
      return val;
    }
    if (typeof val === "string" && val.trim().length > 0) {
      const parsed = Number(val);
      if (!isNaN(parsed) && isFinite(parsed)) {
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

function normalizeRecord(raw: unknown, index: number): GuardrailRecord {
  if (!isRecord(raw)) {
    return {
      id: "record-" + String(index + 1),
      name: "Policy #" + String(index + 1),
      status: "active",
      version: 1,
      summary: "",
      updatedAt: null,
    };
  }

  const id = readString(
    raw,
    ["id", "ruleId", "policyId", "pipelineId", "recordId"],
    "record-" + String(index + 1),
  );
  const rebacLabel =
    typeof raw.namespace === "string" && typeof raw.objectId === "string"
      ? raw.namespace + ":" + raw.objectId
      : "";
  const name = readString(
    raw,
    [
      "name",
      "title",
      "ruleName",
      "policyName",
      "connectorName",
      "routeName",
      "pipelineName",
      "label",
    ],
    rebacLabel.length > 0 ? rebacLabel : id,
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
      "selectedModel",
      "targetSystem",
      "defaultUrl",
      "relation",
      "dlpVerdict",
      "target",
      "action",
      "route",
      "mode",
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
  records: GuardrailRecord[];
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
    "rules",
    "policies",
    "pipelines",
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
        "Authentication required (401). Please sign in to manage workspace guardrails.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this guardrail operation.",
    };
  }
  if (status === 409) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Version conflict (409). This policy was modified elsewhere; refresh and try again.",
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
        "Service temporarily degraded or unavailable (503). Guardrails are running in fallback mode.",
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
  if (isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString();
}

export function PlatformGuardrailsClient({
  workspaceId,
  workspaceSlug,
}: PlatformGuardrailsClientProps) {
  const [activeKey, setActiveKey] = useState<FeatureKey>("r29-f06");
  const [records, setRecords] = useState<GuardrailRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [formName, setFormName] = useState<string>("");
  const [formStatus, setFormStatus] = useState<string>("active");
  const [formPrimary, setFormPrimary] = useState<string>(
    FEATURE_TABS[0].defaultPrimaryValue,
  );
  const [formSecondary, setFormSecondary] = useState<string>(
    FEATURE_TABS[0].defaultSecondaryValue,
  );
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  let activeTab: FeatureTabConfig = FEATURE_TABS[0];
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
      activeTab.endpoint + "?workspaceId=" + encodeURIComponent(workspaceId);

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
  }, [activeTab.endpoint, activeTab.label, workspaceId]);

  useEffect(() => {
    setFormName("");
    setFormStatus("active");
    setFormPrimary(activeTab.defaultPrimaryValue);
    setFormSecondary(activeTab.defaultSecondaryValue);
    setCustomIdempotencyKey("");
    setSuccessMessage(null);
    void fetchRecords();
  }, [
    activeTab.defaultPrimaryValue,
    activeTab.defaultSecondaryValue,
    fetchRecords,
  ]);

  const handleCreate = useCallback(async () => {
    const trimmedName = formName.trim();
    if (trimmedName.length === 0) {
      setErrorState({
        status: null,
        code: "VALIDATION_ERROR",
        message: "Please enter a rule or policy name before creating.",
      });
      return;
    }

    setCreating(true);
    setErrorState(null);
    setSuccessMessage(null);

    const idempotencyKey =
      customIdempotencyKey.trim().length > 0
        ? customIdempotencyKey.trim()
        : generateIdempotencyKey(activeTab.code);

    const payload = buildCreatePayload(
      activeTab,
      workspaceId,
      trimmedName,
      formStatus,
      formPrimary.trim(),
      formSecondary.trim(),
    );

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
            "Failed to create " + activeTab.code + " record.",
          ),
        );
        return;
      }

      setFormName("");
      setCustomIdempotencyKey("");
      setSuccessMessage(
        'Created "' +
          trimmedName +
          '" in ' +
          activeTab.code +
          " (Idempotency-Key: " +
          idempotencyKey +
          ").",
      );
      await fetchRecords();
    } catch (_networkErr) {
      setHealth("degraded");
      setErrorState(
        formatHttpError(
          null,
          null,
          "Network error while creating " + activeTab.code + " record.",
        ),
      );
    } finally {
      setCreating(false);
    }
  }, [
    activeTab,
    customIdempotencyKey,
    fetchRecords,
    formName,
    formPrimary,
    formSecondary,
    formStatus,
    workspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: GuardrailRecord) => {
      const nextStatus = getNextToggleStatus(activeTab.key, record.status);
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
          body: JSON.stringify({
            workspaceId,
            id: record.id,
            expectedVersion: record.version,
            status: nextStatus,
          }),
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
              'Failed to update status for "' + record.name + '".',
            ),
          );
          return;
        }

        setSuccessMessage(
          'Updated "' +
            record.name +
            '" to ' +
            nextStatus +
            " (from v" +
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
            'Network error while updating "' + record.name + '".',
          ),
        );
      } finally {
        setMutatingId(null);
      }
    },
    [activeTab.endpoint, activeTab.key, fetchRecords, workspaceId],
  );

  const handleDelete = useCallback(
    async (record: GuardrailRecord) => {
      setMutatingId(record.id);
      setErrorState(null);
      setSuccessMessage(null);

      const url =
        activeTab.endpoint +
        "?workspaceId=" +
        encodeURIComponent(workspaceId) +
        "&id=" +
        encodeURIComponent(record.id);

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
              'Failed to delete "' + record.name + '".',
            ),
          );
          return;
        }

        setSuccessMessage(
          'Deleted "' + record.name + '" from ' + activeTab.code + ".",
        );
        await fetchRecords();
      } catch (_networkErr) {
        setHealth("degraded");
        setErrorState(
          formatHttpError(
            null,
            null,
            'Network error while deleting "' + record.name + '".',
          ),
        );
      } finally {
        setMutatingId(null);
      }
    },
    [activeTab.code, activeTab.endpoint, fetchRecords, workspaceId],
  );

  const healthBadgeClass =
    health === "healthy"
      ? "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20"
      : health === "degraded"
        ? "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/30"
        : "bg-neutral-100 text-neutral-600 ring-1 ring-inset ring-neutral-500/20";

  const healthDotClass =
    health === "healthy"
      ? "bg-emerald-500"
      : health === "degraded"
        ? "bg-amber-500"
        : "bg-neutral-400";

  const healthLabel =
    health === "healthy"
      ? "Healthy"
      : health === "degraded"
        ? "Degraded"
        : "Checking";

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-col gap-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-neutral-900">
              Platform Guardrails Control Plane
            </h1>
            <span
              className={
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium " +
                healthBadgeClass
              }
              data-testid="guardrails-health-badge"
            >
              <span className={"h-1.5 w-1.5 rounded-full " + healthDotClass} />
              {healthLabel}
            </span>
          </div>
          <p className="text-sm text-neutral-600">
            Workspace{" "}
            <span className="font-mono text-xs font-medium text-neutral-800">
              {workspaceSlug}
            </span>{" "}
            · Batch 2 Routing, Fraud Filtering, Clickstream Sync, ReBAC &amp; AI
            DLP
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void fetchRecords();
          }}
          disabled={loading}
          className="inline-flex items-center justify-center rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-sm transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      <div
        role="tablist"
        aria-label="Platform Guardrails Modules"
        className="flex flex-wrap gap-2 rounded-xl border border-neutral-200 bg-neutral-50 p-2"
      >
        {FEATURE_TABS.map((tab) => {
          const isSelected = tab.key === activeTab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveKey(tab.key)}
              className={
                "flex flex-col rounded-lg px-3.5 py-2 text-left text-xs transition sm:flex-row sm:items-center sm:gap-2 " +
                (isSelected
                  ? "bg-neutral-900 font-semibold text-white shadow-sm"
                  : "bg-white text-neutral-700 ring-1 ring-inset ring-neutral-200 hover:bg-neutral-100")
              }
            >
              <span
                className={
                  "font-mono text-[11px] " +
                  (isSelected ? "text-neutral-300" : "text-neutral-500")
                }
              >
                {tab.code}
              </span>
              <span>{tab.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {errorState && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 font-semibold">
                <span>Request Failed</span>
                {errorState.status !== null && (
                  <span className="rounded bg-red-100 px-1.5 py-0.5 font-mono text-xs text-red-900">
                    {errorState.status}
                  </span>
                )}
                <span className="font-mono text-xs text-red-700">
                  {errorState.code}
                </span>
              </div>
              <p>{errorState.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setErrorState(null)}
              className="rounded px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800"
        >
          <span>{successMessage}</span>
          <button
            type="button"
            onClick={() => setSuccessMessage(null)}
            className="rounded px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm lg:col-span-1">
          <div className="mb-4 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-neutral-900">
                Create {activeTab.code} Policy
              </h2>
              <span className="rounded bg-neutral-100 px-2 py-0.5 font-mono text-[11px] text-neutral-600">
                POST
              </span>
            </div>
            <p className="text-xs text-neutral-600">{activeTab.description}</p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreate();
            }}
            className="space-y-4"
          >
            <div>
              <label
                htmlFor="guardrail-name"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Policy / Rule Name
              </label>
              <input
                id="guardrail-name"
                type="text"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder={activeTab.defaultNamePlaceholder}
                required
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none focus:ring-1 focus:ring-neutral-900"
              />
            </div>

            <div>
              <label
                htmlFor="guardrail-status"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Initial Status
              </label>
              <select
                id="guardrail-status"
                value={formStatus}
                onChange={(e) => setFormStatus(e.target.value)}
                className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none focus:ring-1 focus:ring-neutral-900"
              >
                <option value="active">active</option>
                <option value="paused">paused</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="guardrail-primary"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                {activeTab.primaryFieldLabel}
              </label>
              <input
                id="guardrail-primary"
                type="text"
                value={formPrimary}
                onChange={(e) => setFormPrimary(e.target.value)}
                placeholder={activeTab.primaryFieldPlaceholder}
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none focus:ring-1 focus:ring-neutral-900"
              />
            </div>

            <div>
              <label
                htmlFor="guardrail-secondary"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                {activeTab.secondaryFieldLabel}
              </label>
              <input
                id="guardrail-secondary"
                type="text"
                value={formSecondary}
                onChange={(e) => setFormSecondary(e.target.value)}
                placeholder={activeTab.secondaryFieldPlaceholder}
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none focus:ring-1 focus:ring-neutral-900"
              />
            </div>

            <div>
              <label
                htmlFor="guardrail-idempotency"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Idempotency-Key (optional)
              </label>
              <input
                id="guardrail-idempotency"
                type="text"
                value={customIdempotencyKey}
                onChange={(e) => setCustomIdempotencyKey(e.target.value)}
                placeholder="Auto-generated if left blank"
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none focus:ring-1 focus:ring-neutral-900"
              />
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {creating
                ? "Creating..."
                : "Create " + activeTab.code + " Policy"}
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-neutral-200 bg-white p-5 shadow-sm lg:col-span-2">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-neutral-900">
                {activeTab.code} · {activeTab.label}
              </h2>
              <p className="font-mono text-xs text-neutral-500">
                {activeTab.endpoint}
              </p>
            </div>
            <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-medium text-neutral-700">
              {records.length} {records.length === 1 ? "record" : "records"}
            </span>
          </div>

          {loading ? (
            <div className="space-y-3 py-6" aria-busy="true">
              <div className="h-14 animate-pulse rounded-lg bg-neutral-100" />
              <div className="h-14 animate-pulse rounded-lg bg-neutral-100" />
              <div className="h-14 animate-pulse rounded-lg bg-neutral-100" />
            </div>
          ) : records.length === 0 ? (
            <div className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50 px-6 py-12 text-center">
              <p className="text-sm font-medium text-neutral-900">
                No {activeTab.label} records configured
              </p>
              <p className="mt-1 text-xs text-neutral-600">
                {activeTab.defaultConfigSummary}. Use the form to create your
                first {activeTab.code} policy for this workspace.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-neutral-200 rounded-lg border border-neutral-200">
              {records.map((record) => {
                const isActive =
                  record.status === "active" ||
                  record.status === "enabled" ||
                  record.status === "enforcing";
                const isBusy = mutatingId === record.id;
                const nextStatus = getNextToggleStatus(
                  activeTab.key,
                  record.status,
                );

                return (
                  <div
                    key={record.id}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-neutral-900">
                          {record.name}
                        </span>
                        <span
                          className={
                            "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium " +
                            (isActive
                              ? "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20"
                              : "bg-neutral-100 text-neutral-700 ring-1 ring-inset ring-neutral-500/20")
                          }
                        >
                          {record.status}
                        </span>
                        <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] text-neutral-600">
                          v{record.version}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
                        <span className="font-mono">id: {record.id}</span>
                        <span>
                          Updated: {formatTimestamp(record.updatedAt)}
                        </span>
                      </div>

                      {record.summary.length > 0 && (
                        <p className="text-xs text-neutral-600">
                          {record.summary}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          void handleToggleStatus(record);
                        }}
                        className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isBusy ? "Saving..." : "Set " + nextStatus}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          void handleDelete(record);
                        }}
                        className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isBusy ? "..." : "Delete"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default PlatformGuardrailsClient;
