"use client";

import { useState, useEffect, useCallback } from "react";
import {
  SOVEREIGN_EDGE_ENDPOINTS,
  buildF31CreatePayload,
  buildF32CreatePayload,
  buildF33CreatePayload,
  buildF34CreatePayload,
  buildF35CreatePayload,
  buildSovereignEdgePatchPayload,
  getSovereignEdgeNextToggleStatus,
  type Batch7FeatureKey,
  type F32SandboxTier,
  type F33TextDirection,
} from "./sovereign-edge-payloads";

export interface SovereignEdgeClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface SovereignEdgeFeatureTabConfig {
  key: Batch7FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface SovereignEdgeRecord {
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

const FEATURE_TABS: ReadonlyArray<SovereignEdgeFeatureTabConfig> = [
  {
    key: "r29-f31",
    code: "R29-F31",
    label: "Air-Gapped Helm",
    shortLabel: "Air-Gapped Helm",
    endpoint: SOVEREIGN_EDGE_ENDPOINTS["r29-f31"],
    description:
      "Manage air-gapped sovereign Docker & Helm release bundles, chart versions, registry mirrors, and pinned image digests.",
    emptySummary: "air-gapped sovereign Docker and Helm bundle records",
  },
  {
    key: "r29-f32",
    code: "R29-F32",
    label: "Plugin Runtime",
    shortLabel: "Plugin Runtime",
    endpoint: SOVEREIGN_EDGE_ENDPOINTS["r29-f32"],
    description:
      "Configure sandboxed plugin marketplace hook runtimes, isolation tiers, capabilities, and cold-start latency budgets.",
    emptySummary: "sandboxed plugin marketplace hook runtime records",
  },
  {
    key: "r29-f33",
    code: "R29-F33",
    label: "i18n & RTL Pack",
    shortLabel: "i18n & RTL Pack",
    endpoint: SOVEREIGN_EDGE_ENDPOINTS["r29-f33"],
    description:
      "Publish full i18n RTL/LTR locale bundles, regional compliance codes, and localized message dictionaries.",
    emptySummary: "full i18n RTL and regional compliance pack records",
  },
  {
    key: "r29-f34",
    code: "R29-F34",
    label: "Offline PWA Sync",
    shortLabel: "Offline PWA Sync",
    endpoint: SOVEREIGN_EDGE_ENDPOINTS["r29-f34"],
    description:
      "Track offline-first responsive PWA device cursors, push alert subscriptions, and pending mutation queues.",
    emptySummary: "offline-first responsive PWA push alert records",
  },
  {
    key: "r29-f35",
    code: "R29-F35",
    label: "Domain Agent v2",
    shortLabel: "Domain Agent v2",
    endpoint: SOVEREIGN_EDGE_ENDPOINTS["r29-f35"],
    description:
      "Orchestrate self-optimizing autonomous domain agent v2 runs with scoped objectives and step budgets.",
    emptySummary: "self-optimizing autonomous domain agent v2 runs",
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

function normalizeRecord(raw: unknown, index: number): SovereignEdgeRecord {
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
      "releaseId",
      "pluginId",
      "bundleId",
      "deviceId",
      "runId",
      "recordId",
    ],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "releaseKey",
      "pluginKey",
      "bundleKey",
      "deviceKey",
      "runKey",
      "chartVersion",
      "hookEvent",
      "locale",
      "domainScope",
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
      "registryMirror",
      "sandboxTier",
      "regionCode",
      "objective",
      "domainScope",
      "chartVersion",
      "locale",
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
  records: SovereignEdgeRecord[];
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
    "releases",
    "plugins",
    "bundles",
    "devices",
    "runs",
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
        "Authentication required (401). Please sign in to manage sovereign edge resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this sovereign edge operation.",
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
        "Service temporarily degraded or unavailable (503). Sovereign edge is running in fallback mode.",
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

export function SovereignEdgeClient({
  workspaceSlug,
  workspaceId,
}: SovereignEdgeClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch7FeatureKey>("r29-f31");
  const [records, setRecords] = useState<SovereignEdgeRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F31: Air-Gapped Sovereign Docker & Helm Bundle
  const [f31ReleaseKey, setF31ReleaseKey] = useState<string>("");
  const [f31ChartVersion, setF31ChartVersion] = useState<string>("1.0.0");
  const [f31AirGapped, setF31AirGapped] = useState<boolean>(true);
  const [f31RegistryMirror, setF31RegistryMirror] = useState<string>("");
  const [f31ImageDigests, setF31ImageDigests] = useState<string>("");

  // F32: Sandboxed Plugin Marketplace Hook Runtime
  const [f32PluginKey, setF32PluginKey] = useState<string>("");
  const [f32HookEvent, setF32HookEvent] = useState<string>("");
  const [f32SandboxTier, setF32SandboxTier] =
    useState<F32SandboxTier>("isolate");
  const [f32Capabilities, setF32Capabilities] = useState<string>("");
  const [f32ColdStartBudgetMs, setF32ColdStartBudgetMs] =
    useState<string>("50");

  // F33: Full i18n RTL Regional Compliance Pack
  const [f33BundleKey, setF33BundleKey] = useState<string>("");
  const [f33Locale, setF33Locale] = useState<string>("ar-SA");
  const [f33Direction, setF33Direction] = useState<F33TextDirection>("rtl");
  const [f33RegionCode, setF33RegionCode] = useState<string>("MENA");
  const [f33Messages, setF33Messages] = useState<string>("");

  // F34: Offline-First Responsive PWA Push Alerts
  const [f34DeviceKey, setF34DeviceKey] = useState<string>("");
  const [f34CursorSeq, setF34CursorSeq] = useState<string>("0");
  const [f34PushEnabled, setF34PushEnabled] = useState<boolean>(true);
  const [f34PendingMutations, setF34PendingMutations] = useState<string>("0");

  // F35: Self-Optimizing Autonomous Domain Agent v2
  const [f35RunKey, setF35RunKey] = useState<string>("");
  const [f35DomainScope, setF35DomainScope] = useState<string>("");
  const [f35MaxSteps, setF35MaxSteps] = useState<string>("10");
  const [f35Objective, setF35Objective] = useState<string>("");

  let activeTab: SovereignEdgeFeatureTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f31") {
      if (
        f31ReleaseKey.trim().length === 0 ||
        f31ChartVersion.trim().length === 0 ||
        f31RegistryMirror.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter a release key, chart version, and registry mirror before creating.",
        });
        return;
      }
      const built = buildF31CreatePayload({
        workspaceId: resolvedWorkspaceId,
        releaseKey: f31ReleaseKey,
        chartVersion: f31ChartVersion,
        airGapped: f31AirGapped,
        registryMirror: f31RegistryMirror,
        imageDigests: f31ImageDigests,
      });
      payload = built;
      displayLabel = built.releaseKey;
    } else if (activeTab.key === "r29-f32") {
      if (
        f32PluginKey.trim().length === 0 ||
        f32HookEvent.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a plugin key and a hook event before creating.",
        });
        return;
      }
      const built = buildF32CreatePayload({
        workspaceId: resolvedWorkspaceId,
        pluginKey: f32PluginKey,
        hookEvent: f32HookEvent,
        sandboxTier: f32SandboxTier,
        capabilities: f32Capabilities,
        coldStartBudgetMs: f32ColdStartBudgetMs,
      });
      payload = built;
      displayLabel = built.pluginKey;
    } else if (activeTab.key === "r29-f33") {
      if (
        f33BundleKey.trim().length === 0 ||
        f33Locale.trim().length === 0 ||
        f33RegionCode.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter a bundle key, locale, and region code before creating.",
        });
        return;
      }
      const built = buildF33CreatePayload({
        workspaceId: resolvedWorkspaceId,
        bundleKey: f33BundleKey,
        locale: f33Locale,
        direction: f33Direction,
        regionCode: f33RegionCode,
        messages: f33Messages,
      });
      payload = built;
      displayLabel = built.bundleKey;
    } else if (activeTab.key === "r29-f34") {
      if (f34DeviceKey.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a device key before creating.",
        });
        return;
      }
      const built = buildF34CreatePayload({
        workspaceId: resolvedWorkspaceId,
        deviceKey: f34DeviceKey,
        cursorSeq: f34CursorSeq,
        pushEnabled: f34PushEnabled,
        pendingMutations: f34PendingMutations,
      });
      payload = built;
      displayLabel = built.deviceKey;
    } else {
      if (
        f35RunKey.trim().length === 0 ||
        f35DomainScope.trim().length === 0 ||
        f35Objective.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter a run key, domain scope, and objective before creating.",
        });
        return;
      }
      const built = buildF35CreatePayload({
        workspaceId: resolvedWorkspaceId,
        runKey: f35RunKey,
        domainScope: f35DomainScope,
        maxSteps: f35MaxSteps,
        objective: f35Objective,
      });
      payload = built;
      displayLabel = built.runKey;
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
      if (activeTab.key === "r29-f31") {
        setF31ReleaseKey("");
        setF31RegistryMirror("");
        setF31ImageDigests("");
      } else if (activeTab.key === "r29-f32") {
        setF32PluginKey("");
        setF32HookEvent("");
        setF32Capabilities("");
      } else if (activeTab.key === "r29-f33") {
        setF33BundleKey("");
        setF33Messages("");
      } else if (activeTab.key === "r29-f34") {
        setF34DeviceKey("");
        setF34CursorSeq("0");
        setF34PendingMutations("0");
      } else {
        setF35RunKey("");
        setF35DomainScope("");
        setF35Objective("");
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
    f31AirGapped,
    f31ChartVersion,
    f31ImageDigests,
    f31RegistryMirror,
    f31ReleaseKey,
    f32Capabilities,
    f32ColdStartBudgetMs,
    f32HookEvent,
    f32PluginKey,
    f32SandboxTier,
    f33BundleKey,
    f33Direction,
    f33Locale,
    f33Messages,
    f33RegionCode,
    f34CursorSeq,
    f34DeviceKey,
    f34PendingMutations,
    f34PushEnabled,
    f35DomainScope,
    f35MaxSteps,
    f35Objective,
    f35RunKey,
    fetchRecords,
    resolvedWorkspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: SovereignEdgeRecord) => {
      const nextStatus = getSovereignEdgeNextToggleStatus(record.status);
      const patchPayload = buildSovereignEdgePatchPayload(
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
    async (record: SovereignEdgeRecord) => {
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
        aria-label="Sovereign Edge Modules"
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
          <code className="rounded bg-neutral-100 px-2 py-1 text-xs text-neutral-700">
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
          {activeTab.key === "r29-f31" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f31-release-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Release Key
                </label>
                <input
                  id="f31-release-key"
                  type="text"
                  value={f31ReleaseKey}
                  onChange={(e) => setF31ReleaseKey(e.target.value)}
                  placeholder="helm-sovereign-2026-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f31-chart-version"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Chart Version
                </label>
                <input
                  id="f31-chart-version"
                  type="text"
                  value={f31ChartVersion}
                  onChange={(e) => setF31ChartVersion(e.target.value)}
                  placeholder="1.0.0"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f31-registry-mirror"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Registry Mirror
                </label>
                <input
                  id="f31-registry-mirror"
                  type="text"
                  value={f31RegistryMirror}
                  onChange={(e) => setF31RegistryMirror(e.target.value)}
                  placeholder="registry.internal.corp/dub"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f31-image-digests"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Image Digests (comma or newline separated)
                </label>
                <input
                  id="f31-image-digests"
                  type="text"
                  value={f31ImageDigests}
                  onChange={(e) => setF31ImageDigests(e.target.value)}
                  placeholder="sha256:abc123..., sha256:def456..."
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f31-air-gapped"
                    type="checkbox"
                    checked={f31AirGapped}
                    onChange={(e) => setF31AirGapped(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Air-Gapped Bundle
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f32" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f32-plugin-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Plugin Key
                </label>
                <input
                  id="f32-plugin-key"
                  type="text"
                  value={f32PluginKey}
                  onChange={(e) => setF32PluginKey(e.target.value)}
                  placeholder="plugin-utm-enricher"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f32-hook-event"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Hook Event
                </label>
                <input
                  id="f32-hook-event"
                  type="text"
                  value={f32HookEvent}
                  onChange={(e) => setF32HookEvent(e.target.value)}
                  placeholder="link.created"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f32-sandbox-tier"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Sandbox Tier
                </label>
                <select
                  id="f32-sandbox-tier"
                  value={f32SandboxTier}
                  onChange={(e) =>
                    setF32SandboxTier(e.target.value as F32SandboxTier)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="isolate">isolate</option>
                  <option value="wasm">wasm</option>
                  <option value="worker">worker</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f32-cold-start-budget-ms"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Cold-Start Budget (ms)
                </label>
                <input
                  id="f32-cold-start-budget-ms"
                  type="number"
                  min={1}
                  step={1}
                  value={f32ColdStartBudgetMs}
                  onChange={(e) => setF32ColdStartBudgetMs(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f32-capabilities"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Capabilities (comma-separated)
                </label>
                <input
                  id="f32-capabilities"
                  type="text"
                  value={f32Capabilities}
                  onChange={(e) => setF32Capabilities(e.target.value)}
                  placeholder="links:read, headers:append, kv:read"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f33" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f33-bundle-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Bundle Key
                </label>
                <input
                  id="f33-bundle-key"
                  type="text"
                  value={f33BundleKey}
                  onChange={(e) => setF33BundleKey(e.target.value)}
                  placeholder="i18n-ar-sa-v1"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f33-locale"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Locale
                </label>
                <input
                  id="f33-locale"
                  type="text"
                  value={f33Locale}
                  onChange={(e) => setF33Locale(e.target.value)}
                  placeholder="ar-SA"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f33-direction"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Direction
                </label>
                <select
                  id="f33-direction"
                  value={f33Direction}
                  onChange={(e) =>
                    setF33Direction(e.target.value as F33TextDirection)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="ltr">ltr</option>
                  <option value="rtl">rtl</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f33-region-code"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Region Code
                </label>
                <input
                  id="f33-region-code"
                  type="text"
                  value={f33RegionCode}
                  onChange={(e) => setF33RegionCode(e.target.value)}
                  placeholder="MENA"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f33-messages"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Messages (JSON object or key=value lines)
                </label>
                <textarea
                  id="f33-messages"
                  rows={2}
                  value={f33Messages}
                  onChange={(e) => setF33Messages(e.target.value)}
                  placeholder='{"welcome": "مرحبا", "cta": "ابدأ الآن"}'
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 font-mono text-xs focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f34" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f34-device-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Device Key
                </label>
                <input
                  id="f34-device-key"
                  type="text"
                  value={f34DeviceKey}
                  onChange={(e) => setF34DeviceKey(e.target.value)}
                  placeholder="pwa-ios-001"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f34-cursor-seq"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Cursor Seq (&gt;= 0)
                </label>
                <input
                  id="f34-cursor-seq"
                  type="number"
                  min={0}
                  step={1}
                  value={f34CursorSeq}
                  onChange={(e) => setF34CursorSeq(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f34-pending-mutations"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Pending Mutations (&gt;= 0)
                </label>
                <input
                  id="f34-pending-mutations"
                  type="number"
                  min={0}
                  step={1}
                  value={f34PendingMutations}
                  onChange={(e) => setF34PendingMutations(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f34-push-enabled"
                    type="checkbox"
                    checked={f34PushEnabled}
                    onChange={(e) => setF34PushEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Push Alerts Enabled
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f35" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f35-run-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Run Key
                </label>
                <input
                  id="f35-run-key"
                  type="text"
                  value={f35RunKey}
                  onChange={(e) => setF35RunKey(e.target.value)}
                  placeholder="agent-run-2026-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f35-domain-scope"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Domain Scope
                </label>
                <input
                  id="f35-domain-scope"
                  type="text"
                  value={f35DomainScope}
                  onChange={(e) => setF35DomainScope(e.target.value)}
                  placeholder="go.example.com"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f35-max-steps"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Max Steps (&gt;= 1)
                </label>
                <input
                  id="f35-max-steps"
                  type="number"
                  min={1}
                  step={1}
                  value={f35MaxSteps}
                  onChange={(e) => setF35MaxSteps(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label
                  htmlFor="f35-objective"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Objective
                </label>
                <input
                  id="f35-objective"
                  type="text"
                  value={f35Objective}
                  onChange={(e) => setF35Objective(e.target.value)}
                  placeholder="Optimize redirect routing latency and prune stale vanity rules."
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <label
                htmlFor="se-idempotency-key"
                className="mb-1 block text-xs font-medium text-neutral-600"
              >
                Optional Idempotency-Key
              </label>
              <input
                id="se-idempotency-key"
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
                  const nextStatus = getSovereignEdgeNextToggleStatus(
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
                            record.status === "disabled"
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
