"use client";

import { useState, useEffect, useCallback } from "react";
import {
  PLATFORM_EXPERIENCE_ENDPOINTS,
  buildF21CreatePayload,
  buildF22CreatePayload,
  buildF23CreatePayload,
  buildF24CreatePayload,
  buildF25CreatePayload,
  buildPlatformExperiencePatchPayload,
  getPlatformExperienceNextToggleStatus,
  type Batch5FeatureKey,
  type F23EmbedMode,
  type F24TemplateName,
} from "./platform-experience-payloads";

export interface PlatformExperienceClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface ExperienceFeatureTabConfig {
  key: Batch5FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface ExperienceRecord {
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

const FEATURE_TABS: ReadonlyArray<ExperienceFeatureTabConfig> = [
  {
    key: "r29-f21",
    code: "R29-F21",
    label: "Edge Cache & Perf",
    shortLabel: "Edge Cache & Perf",
    endpoint: PLATFORM_EXPERIENCE_ENDPOINTS["r29-f21"],
    description:
      "Configure edge caching policies, route patterns, TTL durations, and stale-while-revalidate windows.",
    emptySummary: "Edge caching and streaming latency optimization policies",
  },
  {
    key: "r29-f22",
    code: "R29-F22",
    label: "CRDT Co-Editing",
    shortLabel: "CRDT Co-Editing",
    endpoint: PLATFORM_EXPERIENCE_ENDPOINTS["r29-f22"],
    description:
      "Create and manage R11 CRDT multiplayer co-editing documents with peer attribution and live presence.",
    emptySummary: "R11 CRDT multiplayer co-editing and presence documents",
  },
  {
    key: "r29-f23",
    code: "R29-F23",
    label: "Embedded BI",
    shortLabel: "Embedded BI",
    endpoint: PLATFORM_EXPERIENCE_ENDPOINTS["r29-f23"],
    description:
      "Provision R37 embedded analytics executive dashboards with signed JWT, private iframe, or readonly links.",
    emptySummary: "R37 embedded analytics and executive dashboard definitions",
  },
  {
    key: "r29-f24",
    code: "R29-F24",
    label: "PDF Reports",
    shortLabel: "PDF Reports",
    endpoint: PLATFORM_EXPERIENCE_ENDPOINTS["r29-f24"],
    description:
      "Generate R01 deterministic branded PDF report exports across executive, audit, payout, and SLA templates.",
    emptySummary: "R01 deterministic branded PDF report export jobs",
  },
  {
    key: "r29-f25",
    code: "R29-F25",
    label: "Feature Flags",
    shortLabel: "Feature Flags",
    endpoint: PLATFORM_EXPERIENCE_ENDPOINTS["r29-f25"],
    description:
      "Control R16 feature flags with percentage rollouts and immediate kill-switch overrides.",
    emptySummary: "R16 feature flags and controlled rollout SDK definitions",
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

function normalizeRecord(raw: unknown, index: number): ExperienceRecord {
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
      "policyId",
      "docId",
      "dashboardId",
      "reportId",
      "flagId",
      "recordId",
    ],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "policyKey",
      "docSlug",
      "dashboardSlug",
      "reportSlug",
      "flagKey",
      "name",
      "title",
      "label",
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
      "routePattern",
      "peerId",
      "embedMode",
      "templateName",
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
  records: ExperienceRecord[];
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
    "policies",
    "documents",
    "docs",
    "dashboards",
    "reports",
    "flags",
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
        "Authentication required (401). Please sign in to manage platform experience resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this platform experience operation.",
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
        "Service temporarily degraded or unavailable (503). Platform experience is running in fallback mode.",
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

export function PlatformExperienceClient({
  workspaceSlug,
  workspaceId,
}: PlatformExperienceClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch5FeatureKey>("r29-f21");
  const [records, setRecords] = useState<ExperienceRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F21: Edge Cache & Perf
  const [f21PolicyKey, setF21PolicyKey] = useState<string>("");
  const [f21RoutePattern, setF21RoutePattern] =
    useState<string>("/api/v2/links/*");
  const [f21TtlSeconds, setF21TtlSeconds] = useState<string>("60");
  const [f21StaleWhileRevalidate, setF21StaleWhileRevalidate] =
    useState<string>("30");

  // F22: CRDT Co-Editing
  const [f22DocSlug, setF22DocSlug] = useState<string>("");
  const [f22PeerId, setF22PeerId] = useState<string>("");
  const [f22Content, setF22Content] = useState<string>("");

  // F23: Embedded BI
  const [f23DashboardSlug, setF23DashboardSlug] = useState<string>("");
  const [f23EmbedMode, setF23EmbedMode] = useState<F23EmbedMode>("signed_jwt");
  const [f23RefreshSeconds, setF23RefreshSeconds] = useState<string>("60");

  // F24: PDF Reports
  const [f24ReportSlug, setF24ReportSlug] = useState<string>("");
  const [f24TemplateName, setF24TemplateName] =
    useState<F24TemplateName>("executive_summary");

  // F25: Feature Flags
  const [f25FlagKey, setF25FlagKey] = useState<string>("");
  const [f25RolloutPct, setF25RolloutPct] = useState<string>("25");
  const [f25KillSwitch, setF25KillSwitch] = useState<boolean>(false);

  let activeTab: ExperienceFeatureTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f21") {
      if (
        f21PolicyKey.trim().length === 0 ||
        f21RoutePattern.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a policy key and a route pattern before creating.",
        });
        return;
      }
      const built = buildF21CreatePayload({
        policyKey: f21PolicyKey,
        routePattern: f21RoutePattern,
        ttlSeconds: f21TtlSeconds,
        staleWhileRevalidate: f21StaleWhileRevalidate,
      });
      payload = built;
      displayLabel = built.policyKey;
    } else if (activeTab.key === "r29-f22") {
      if (f22DocSlug.trim().length === 0 || f22PeerId.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a document slug and a peer ID before creating.",
        });
        return;
      }
      const built = buildF22CreatePayload({
        docSlug: f22DocSlug,
        peerId: f22PeerId,
        content: f22Content,
      });
      payload = built;
      displayLabel = built.docSlug;
    } else if (activeTab.key === "r29-f23") {
      if (f23DashboardSlug.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a dashboard slug before creating.",
        });
        return;
      }
      const built = buildF23CreatePayload({
        dashboardSlug: f23DashboardSlug,
        embedMode: f23EmbedMode,
        refreshSeconds: f23RefreshSeconds,
      });
      payload = built;
      displayLabel = built.dashboardSlug;
    } else if (activeTab.key === "r29-f24") {
      if (f24ReportSlug.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a report slug before creating.",
        });
        return;
      }
      const built = buildF24CreatePayload({
        reportSlug: f24ReportSlug,
        templateName: f24TemplateName,
      });
      payload = built;
      displayLabel = built.reportSlug;
    } else {
      if (f25FlagKey.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a flag key before creating.",
        });
        return;
      }
      const built = buildF25CreatePayload({
        flagKey: f25FlagKey,
        rolloutPct: f25RolloutPct,
        killSwitch: f25KillSwitch,
      });
      payload = built;
      displayLabel = built.flagKey;
    }

    setCreating(true);
    setErrorState(null);
    setSuccessMessage(null);

    const idempotencyKey =
      customIdempotencyKey.trim().length > 0
        ? customIdempotencyKey.trim()
        : generateIdempotencyKey(activeTab.code);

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

      if (activeTab.key === "r29-f21") {
        setF21PolicyKey("");
      } else if (activeTab.key === "r29-f22") {
        setF22DocSlug("");
        setF22PeerId("");
        setF22Content("");
      } else if (activeTab.key === "r29-f23") {
        setF23DashboardSlug("");
      } else if (activeTab.key === "r29-f24") {
        setF24ReportSlug("");
      } else {
        setF25FlagKey("");
      }
      setCustomIdempotencyKey("");
      setSuccessMessage(
        'Created "' +
          displayLabel +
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
    activeTab.code,
    activeTab.endpoint,
    activeTab.key,
    customIdempotencyKey,
    f21PolicyKey,
    f21RoutePattern,
    f21StaleWhileRevalidate,
    f21TtlSeconds,
    f22Content,
    f22DocSlug,
    f22PeerId,
    f23DashboardSlug,
    f23EmbedMode,
    f23RefreshSeconds,
    f24ReportSlug,
    f24TemplateName,
    f25FlagKey,
    f25KillSwitch,
    f25RolloutPct,
    fetchRecords,
  ]);

  const handleToggleStatus = useCallback(
    async (record: ExperienceRecord) => {
      const nextStatus = getPlatformExperienceNextToggleStatus(record.status);
      setMutatingId(record.id);
      setErrorState(null);
      setSuccessMessage(null);

      const patchPayload = buildPlatformExperiencePatchPayload(
        record.id,
        record.version,
        nextStatus,
        resolvedWorkspaceId,
      );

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
    [activeTab.endpoint, fetchRecords, resolvedWorkspaceId],
  );

  const handleDelete = useCallback(
    async (record: ExperienceRecord) => {
      setMutatingId(record.id);
      setErrorState(null);
      setSuccessMessage(null);

      const url =
        activeTab.endpoint +
        "?workspaceId=" +
        encodeURIComponent(resolvedWorkspaceId) +
        "&id=" +
        encodeURIComponent(record.id) +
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
              'Failed to delete "' + record.name + '".',
            ),
          );
          return;
        }

        setSuccessMessage(
          'Deleted "' +
            record.name +
            '" from ' +
            activeTab.code +
            " (v" +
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
            'Network error while deleting "' + record.name + '".',
          ),
        );
      } finally {
        setMutatingId(null);
      }
    },
    [activeTab.code, activeTab.endpoint, fetchRecords, resolvedWorkspaceId],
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

  const inputClassName =
    "w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none focus:ring-1 focus:ring-neutral-900";
  const selectClassName =
    "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none focus:ring-1 focus:ring-neutral-900";

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-col gap-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-neutral-900">
              Platform Experience Control Plane
            </h1>
            <span
              className={
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium " +
                healthBadgeClass
              }
              data-testid="platform-experience-health-badge"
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
            · Batch 5 Edge Cache &amp; Perf, CRDT Co-Editing, Embedded BI, PDF
            Reports, and Feature Flags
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
        aria-label="Platform Experience Modules"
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
                Create {activeTab.code} Record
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
            {activeTab.key === "r29-f21" && (
              <>
                <div>
                  <label
                    htmlFor="f21-policy-key"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Policy Key
                  </label>
                  <input
                    id="f21-policy-key"
                    type="text"
                    value={f21PolicyKey}
                    onChange={(e) => setF21PolicyKey(e.target.value)}
                    placeholder="links-edge-default"
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f21-route-pattern"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Route Pattern
                  </label>
                  <input
                    id="f21-route-pattern"
                    type="text"
                    value={f21RoutePattern}
                    onChange={(e) => setF21RoutePattern(e.target.value)}
                    placeholder="/api/v2/links/*"
                    required
                    className={inputClassName + " font-mono text-xs"}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f21-ttl-seconds"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    TTL (seconds)
                  </label>
                  <input
                    id="f21-ttl-seconds"
                    type="number"
                    min={0}
                    value={f21TtlSeconds}
                    onChange={(e) => setF21TtlSeconds(e.target.value)}
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f21-swr"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Stale-While-Revalidate (seconds)
                  </label>
                  <input
                    id="f21-swr"
                    type="number"
                    min={0}
                    value={f21StaleWhileRevalidate}
                    onChange={(e) => setF21StaleWhileRevalidate(e.target.value)}
                    required
                    className={inputClassName}
                  />
                </div>
              </>
            )}

            {activeTab.key === "r29-f22" && (
              <>
                <div>
                  <label
                    htmlFor="f22-doc-slug"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Document Slug
                  </label>
                  <input
                    id="f22-doc-slug"
                    type="text"
                    value={f22DocSlug}
                    onChange={(e) => setF22DocSlug(e.target.value)}
                    placeholder="q4-launch-brief"
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f22-peer-id"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Peer ID
                  </label>
                  <input
                    id="f22-peer-id"
                    type="text"
                    value={f22PeerId}
                    onChange={(e) => setF22PeerId(e.target.value)}
                    placeholder="peer-editor-01"
                    required
                    className={inputClassName + " font-mono text-xs"}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f22-content"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Initial Content
                  </label>
                  <textarea
                    id="f22-content"
                    rows={4}
                    value={f22Content}
                    onChange={(e) => setF22Content(e.target.value)}
                    placeholder="Collaborative document body..."
                    className={inputClassName}
                  />
                </div>
              </>
            )}

            {activeTab.key === "r29-f23" && (
              <>
                <div>
                  <label
                    htmlFor="f23-dashboard-slug"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Dashboard Slug
                  </label>
                  <input
                    id="f23-dashboard-slug"
                    type="text"
                    value={f23DashboardSlug}
                    onChange={(e) => setF23DashboardSlug(e.target.value)}
                    placeholder="exec-growth-overview"
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f23-embed-mode"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Embed Mode
                  </label>
                  <select
                    id="f23-embed-mode"
                    value={f23EmbedMode}
                    onChange={(e) =>
                      setF23EmbedMode(e.target.value as F23EmbedMode)
                    }
                    className={selectClassName}
                  >
                    <option value="signed_jwt">signed_jwt</option>
                    <option value="private_iframe">private_iframe</option>
                    <option value="readonly_link">readonly_link</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="f23-refresh-seconds"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Refresh Interval (seconds)
                  </label>
                  <input
                    id="f23-refresh-seconds"
                    type="number"
                    min={1}
                    value={f23RefreshSeconds}
                    onChange={(e) => setF23RefreshSeconds(e.target.value)}
                    required
                    className={inputClassName}
                  />
                </div>
              </>
            )}

            {activeTab.key === "r29-f24" && (
              <>
                <div>
                  <label
                    htmlFor="f24-report-slug"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Report Slug
                  </label>
                  <input
                    id="f24-report-slug"
                    type="text"
                    value={f24ReportSlug}
                    onChange={(e) => setF24ReportSlug(e.target.value)}
                    placeholder="dec-2026-board-pack"
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f24-template-name"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Template Name
                  </label>
                  <select
                    id="f24-template-name"
                    value={f24TemplateName}
                    onChange={(e) =>
                      setF24TemplateName(e.target.value as F24TemplateName)
                    }
                    className={selectClassName}
                  >
                    <option value="executive_summary">executive_summary</option>
                    <option value="attribution_audit">attribution_audit</option>
                    <option value="partner_payout">partner_payout</option>
                    <option value="sla_compliance">sla_compliance</option>
                  </select>
                </div>
              </>
            )}

            {activeTab.key === "r29-f25" && (
              <>
                <div>
                  <label
                    htmlFor="f25-flag-key"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Flag Key
                  </label>
                  <input
                    id="f25-flag-key"
                    type="text"
                    value={f25FlagKey}
                    onChange={(e) => setF25FlagKey(e.target.value)}
                    placeholder="edge-streaming-v2"
                    required
                    className={inputClassName + " font-mono text-xs"}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f25-rollout-pct"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Rollout Percentage (0–100)
                  </label>
                  <input
                    id="f25-rollout-pct"
                    type="number"
                    min={0}
                    max={100}
                    value={f25RolloutPct}
                    onChange={(e) => setF25RolloutPct(e.target.value)}
                    required
                    className={inputClassName}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="f25-kill-switch"
                    type="checkbox"
                    checked={f25KillSwitch}
                    onChange={(e) => setF25KillSwitch(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  <label
                    htmlFor="f25-kill-switch"
                    className="text-xs font-medium text-neutral-700"
                  >
                    Enable Kill Switch (force off)
                  </label>
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="platform-experience-idempotency"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Idempotency-Key (optional)
              </label>
              <input
                id="platform-experience-idempotency"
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
                : "Create " + activeTab.code + " Record"}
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
                {activeTab.emptySummary}. Use the form to create your first{" "}
                {activeTab.code} record for this workspace.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-neutral-200 rounded-lg border border-neutral-200">
              {records.map((record) => {
                const isActive =
                  record.status === "active" ||
                  record.status === "enabled" ||
                  record.status === "enforcing" ||
                  record.status === "published" ||
                  record.status === "synced" ||
                  record.status === "completed";
                const isBusy = mutatingId === record.id;
                const nextStatus = getPlatformExperienceNextToggleStatus(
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

export default PlatformExperienceClient;
