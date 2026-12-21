"use client";

import { useState, useEffect, useCallback } from "react";
import {
  GLOBAL_FEDERATION_ENDPOINTS,
  buildF36CreatePayload,
  buildF37CreatePayload,
  buildF38CreatePayload,
  buildF39CreatePayload,
  buildF40CreatePayload,
  buildGlobalFederationPatchPayload,
  getGlobalFederationNextToggleStatus,
  type Batch8FeatureKey,
  type F36ReplicationMode,
  type F38Theme,
  type F39Platform,
  type F40BindingStatus,
  type F40PlatformId,
} from "./global-federation-payloads";

export interface GlobalFederationClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface GlobalFederationFeatureTabConfig {
  key: Batch8FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface GlobalFederationRecord {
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

const FEATURE_TABS: ReadonlyArray<GlobalFederationFeatureTabConfig> = [
  {
    key: "r29-f36",
    code: "R29-F36",
    label: "Multi-Region Geo-Replication",
    shortLabel: "Geo-Replication",
    endpoint: GLOBAL_FEDERATION_ENDPOINTS["r29-f36"],
    description:
      "Configure active-active or active-passive multi-region shards, replica regions, and TTFB latency budgets.",
    emptySummary: "active-active multi-region geo-replication shard records",
  },
  {
    key: "r29-f37",
    code: "R29-F37",
    label: "Cross-Org Federation",
    shortLabel: "Data Marketplace",
    endpoint: GLOBAL_FEDERATION_ENDPOINTS["r29-f37"],
    description:
      "Manage cross-org federated sharing contracts, partner organization IDs, and offered/requested data scopes.",
    emptySummary: "cross-org federated sharing data marketplace records",
  },
  {
    key: "r29-f38",
    code: "R29-F38",
    label: "Standalone Web App",
    shortLabel: "Web App Shell",
    endpoint: GLOBAL_FEDERATION_ENDPOINTS["r29-f38"],
    description:
      "Track standalone web application sessions, shell versions, themes, command palette flags, and standalone mode.",
    emptySummary: "standalone web application session records",
  },
  {
    key: "r29-f39",
    code: "R29-F39",
    label: "Standalone Desktop App",
    shortLabel: "Desktop Sync",
    endpoint: GLOBAL_FEDERATION_ENDPOINTS["r29-f39"],
    description:
      "Monitor standalone desktop devices across macOS, Windows, and Linux with sequence cursors and air-gapped queue states.",
    emptySummary: "standalone desktop application device records",
  },
  {
    key: "r29-f40",
    code: "R29-F40",
    label: "Platform Integration",
    shortLabel: "Meridian OS",
    endpoint: GLOBAL_FEDERATION_ENDPOINTS["r29-f40"],
    description:
      "Bind workspaces to P1/P2/P5 platform integrations, monitor binding status, and configure fallback timeouts.",
    emptySummary: "final platform integration binding records",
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

function normalizeRecord(raw: unknown, index: number): GlobalFederationRecord {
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
      "shardId",
      "federationId",
      "sessionId",
      "deviceId",
      "bindingId",
      "recordId",
    ],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "shardKey",
      "federationKey",
      "sessionKey",
      "deviceId",
      "bindingKey",
      "partnerOrgId",
      "homeRegion",
      "shellVersion",
      "platformId",
      "name",
      "title",
    ],
    id,
  );
  const status = readString(
    raw,
    ["status", "bindingStatus", "state"],
    "active",
  ).toLowerCase();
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
      "replicationMode",
      "homeRegion",
      "partnerOrgId",
      "shellVersion",
      "theme",
      "platform",
      "platformId",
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
  records: GlobalFederationRecord[];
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
    "shards",
    "federations",
    "sessions",
    "devices",
    "bindings",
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
        "Authentication required (401). Please sign in to manage global federation resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this global federation operation.",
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
        "Service temporarily degraded or unavailable (503). Global federation is running in fallback mode.",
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

export function GlobalFederationClient({
  workspaceSlug,
  workspaceId,
}: GlobalFederationClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch8FeatureKey>("r29-f36");
  const [records, setRecords] = useState<GlobalFederationRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F36: Active-Active Multi-Region Geo-Replication
  const [f36ShardKey, setF36ShardKey] = useState<string>("");
  const [f36HomeRegion, setF36HomeRegion] = useState<string>("us-east-1");
  const [f36ReplicaRegions, setF36ReplicaRegions] = useState<string>("");
  const [f36ReplicationMode, setF36ReplicationMode] =
    useState<F36ReplicationMode>("active-active");
  const [f36TtfbBudgetMs, setF36TtfbBudgetMs] = useState<string>("50");

  // F37: Cross-Org Federated Sharing & Data Marketplace
  const [f37FederationKey, setF37FederationKey] = useState<string>("");
  const [f37PartnerOrgId, setF37PartnerOrgId] = useState<string>("");
  const [f37OfferedScopes, setF37OfferedScopes] = useState<string>("");
  const [f37RequestedScopes, setF37RequestedScopes] = useState<string>("");

  // F38: Standalone Web Application
  const [f38SessionKey, setF38SessionKey] = useState<string>("");
  const [f38ShellVersion, setF38ShellVersion] = useState<string>("1.0.0");
  const [f38Theme, setF38Theme] = useState<F38Theme>("system");
  const [f38CommandPaletteEnabled, setF38CommandPaletteEnabled] =
    useState<boolean>(true);
  const [f38StandaloneMode, setF38StandaloneMode] = useState<boolean>(true);

  // F39: Standalone Desktop Application
  const [f39DeviceId, setF39DeviceId] = useState<string>("");
  const [f39Platform, setF39Platform] = useState<F39Platform>("macos");
  const [f39LastSeq, setF39LastSeq] = useState<string>("0");
  const [f39AirGappedMode, setF39AirGappedMode] = useState<boolean>(false);
  const [f39PendingOpsCount, setF39PendingOpsCount] = useState<string>("0");

  // F40: Final Platform Integration (P1 Meridian Revenue OS)
  const [f40BindingKey, setF40BindingKey] = useState<string>("");
  const [f40PlatformId, setF40PlatformId] = useState<F40PlatformId>("P1");
  const [f40BindingStatus, setF40BindingStatus] =
    useState<F40BindingStatus>("standalone");
  const [f40FallbackTimeoutMs, setF40FallbackTimeoutMs] =
    useState<string>("500");

  let activeTab: GlobalFederationFeatureTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f36") {
      if (
        f36ShardKey.trim().length === 0 ||
        f36HomeRegion.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a shard key and a home region before creating.",
        });
        return;
      }
      const built = buildF36CreatePayload({
        workspaceId: resolvedWorkspaceId,
        shardKey: f36ShardKey,
        homeRegion: f36HomeRegion,
        replicaRegions: f36ReplicaRegions,
        replicationMode: f36ReplicationMode,
        ttfbBudgetMs: f36TtfbBudgetMs,
      });
      payload = built;
      displayLabel = built.shardKey;
    } else if (activeTab.key === "r29-f37") {
      if (
        f37FederationKey.trim().length === 0 ||
        f37PartnerOrgId.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a federation key and a partner organization ID before creating.",
        });
        return;
      }
      const built = buildF37CreatePayload({
        workspaceId: resolvedWorkspaceId,
        federationKey: f37FederationKey,
        partnerOrgId: f37PartnerOrgId,
        offeredScopes: f37OfferedScopes,
        requestedScopes: f37RequestedScopes,
      });
      payload = built;
      displayLabel = built.federationKey;
    } else if (activeTab.key === "r29-f38") {
      if (
        f38SessionKey.trim().length === 0 ||
        f38ShellVersion.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a session key and a shell version before creating.",
        });
        return;
      }
      const built = buildF38CreatePayload({
        workspaceId: resolvedWorkspaceId,
        sessionKey: f38SessionKey,
        shellVersion: f38ShellVersion,
        theme: f38Theme,
        commandPaletteEnabled: f38CommandPaletteEnabled,
        standaloneMode: f38StandaloneMode,
      });
      payload = built;
      displayLabel = built.sessionKey;
    } else if (activeTab.key === "r29-f39") {
      if (f39DeviceId.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a device ID before creating.",
        });
        return;
      }
      const built = buildF39CreatePayload({
        workspaceId: resolvedWorkspaceId,
        deviceId: f39DeviceId,
        platform: f39Platform,
        lastSeq: f39LastSeq,
        airGappedMode: f39AirGappedMode,
        pendingOpsCount: f39PendingOpsCount,
      });
      payload = built;
      displayLabel = built.deviceId;
    } else {
      if (f40BindingKey.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a binding key before creating.",
        });
        return;
      }
      const built = buildF40CreatePayload({
        workspaceId: resolvedWorkspaceId,
        bindingKey: f40BindingKey,
        platformId: f40PlatformId,
        bindingStatus: f40BindingStatus,
        fallbackTimeoutMs: f40FallbackTimeoutMs,
      });
      payload = built;
      displayLabel = built.bindingKey;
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
      if (activeTab.key === "r29-f36") {
        setF36ShardKey("");
        setF36ReplicaRegions("");
      } else if (activeTab.key === "r29-f37") {
        setF37FederationKey("");
        setF37PartnerOrgId("");
        setF37OfferedScopes("");
        setF37RequestedScopes("");
      } else if (activeTab.key === "r29-f38") {
        setF38SessionKey("");
      } else if (activeTab.key === "r29-f39") {
        setF39DeviceId("");
        setF39LastSeq("0");
        setF39PendingOpsCount("0");
      } else {
        setF40BindingKey("");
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
    f36HomeRegion,
    f36ReplicaRegions,
    f36ReplicationMode,
    f36ShardKey,
    f36TtfbBudgetMs,
    f37FederationKey,
    f37OfferedScopes,
    f37PartnerOrgId,
    f37RequestedScopes,
    f38CommandPaletteEnabled,
    f38SessionKey,
    f38ShellVersion,
    f38StandaloneMode,
    f38Theme,
    f39AirGappedMode,
    f39DeviceId,
    f39LastSeq,
    f39PendingOpsCount,
    f39Platform,
    f40BindingKey,
    f40BindingStatus,
    f40FallbackTimeoutMs,
    f40PlatformId,
    fetchRecords,
    resolvedWorkspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: GlobalFederationRecord) => {
      const nextStatus = getGlobalFederationNextToggleStatus(record.status);
      const patchPayload = buildGlobalFederationPatchPayload(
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
    async (record: GlobalFederationRecord) => {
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
        aria-label="Global Federation Modules"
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
          {activeTab.key === "r29-f36" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f36-shard-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Shard Key
                </label>
                <input
                  id="f36-shard-key"
                  type="text"
                  value={f36ShardKey}
                  onChange={(e) => setF36ShardKey(e.target.value)}
                  placeholder="shard-global-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f36-home-region"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Home Region
                </label>
                <input
                  id="f36-home-region"
                  type="text"
                  value={f36HomeRegion}
                  onChange={(e) => setF36HomeRegion(e.target.value)}
                  placeholder="us-east-1"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f36-replication-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Replication Mode
                </label>
                <select
                  id="f36-replication-mode"
                  value={f36ReplicationMode}
                  onChange={(e) =>
                    setF36ReplicationMode(e.target.value as F36ReplicationMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="active-active">active-active</option>
                  <option value="active-passive">active-passive</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f36-ttfb-budget-ms"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  TTFB Budget (ms)
                </label>
                <input
                  id="f36-ttfb-budget-ms"
                  type="number"
                  min={1}
                  step={1}
                  value={f36TtfbBudgetMs}
                  onChange={(e) => setF36TtfbBudgetMs(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f36-replica-regions"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Replica Regions (comma or newline separated)
                </label>
                <input
                  id="f36-replica-regions"
                  type="text"
                  value={f36ReplicaRegions}
                  onChange={(e) => setF36ReplicaRegions(e.target.value)}
                  placeholder="eu-central-1, ap-south-1"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f37" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="f37-federation-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Federation Key
                </label>
                <input
                  id="f37-federation-key"
                  type="text"
                  value={f37FederationKey}
                  onChange={(e) => setF37FederationKey(e.target.value)}
                  placeholder="fed-partner-acme-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f37-partner-org-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Partner Org ID
                </label>
                <input
                  id="f37-partner-org-id"
                  type="text"
                  value={f37PartnerOrgId}
                  onChange={(e) => setF37PartnerOrgId(e.target.value)}
                  placeholder="org_partner_acme"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f37-offered-scopes"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Offered Scopes (comma-separated)
                </label>
                <input
                  id="f37-offered-scopes"
                  type="text"
                  value={f37OfferedScopes}
                  onChange={(e) => setF37OfferedScopes(e.target.value)}
                  placeholder="analytics:read, links:summary"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f37-requested-scopes"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Requested Scopes (comma-separated)
                </label>
                <input
                  id="f37-requested-scopes"
                  type="text"
                  value={f37RequestedScopes}
                  onChange={(e) => setF37RequestedScopes(e.target.value)}
                  placeholder="conversions:read, campaigns:list"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f38" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f38-session-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Session Key
                </label>
                <input
                  id="f38-session-key"
                  type="text"
                  value={f38SessionKey}
                  onChange={(e) => setF38SessionKey(e.target.value)}
                  placeholder="web-session-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f38-shell-version"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Shell Version
                </label>
                <input
                  id="f38-shell-version"
                  type="text"
                  value={f38ShellVersion}
                  onChange={(e) => setF38ShellVersion(e.target.value)}
                  placeholder="1.0.0"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f38-theme"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Theme
                </label>
                <select
                  id="f38-theme"
                  value={f38Theme}
                  onChange={(e) => setF38Theme(e.target.value as F38Theme)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="system">system</option>
                  <option value="light">light</option>
                  <option value="dark">dark</option>
                </select>
              </div>
              <div className="flex items-center pt-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f38-command-palette-enabled"
                    type="checkbox"
                    checked={f38CommandPaletteEnabled}
                    onChange={(e) =>
                      setF38CommandPaletteEnabled(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Command Palette Enabled
                </label>
              </div>
              <div className="flex items-center pt-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f38-standalone-mode"
                    type="checkbox"
                    checked={f38StandaloneMode}
                    onChange={(e) => setF38StandaloneMode(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Standalone Mode
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f39" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f39-device-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Device ID
                </label>
                <input
                  id="f39-device-id"
                  type="text"
                  value={f39DeviceId}
                  onChange={(e) => setF39DeviceId(e.target.value)}
                  placeholder="desktop-mac-001"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f39-platform"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Platform
                </label>
                <select
                  id="f39-platform"
                  value={f39Platform}
                  onChange={(e) =>
                    setF39Platform(e.target.value as F39Platform)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="macos">macos</option>
                  <option value="windows">windows</option>
                  <option value="linux">linux</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f39-last-seq"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Last Seq (&gt;= 0)
                </label>
                <input
                  id="f39-last-seq"
                  type="number"
                  min={0}
                  step={1}
                  value={f39LastSeq}
                  onChange={(e) => setF39LastSeq(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f39-pending-ops-count"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Pending Ops Count (&gt;= 0)
                </label>
                <input
                  id="f39-pending-ops-count"
                  type="number"
                  min={0}
                  step={1}
                  value={f39PendingOpsCount}
                  onChange={(e) => setF39PendingOpsCount(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f39-air-gapped-mode"
                    type="checkbox"
                    checked={f39AirGappedMode}
                    onChange={(e) => setF39AirGappedMode(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Air-Gapped Mode
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f40" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f40-binding-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Binding Key
                </label>
                <input
                  id="f40-binding-key"
                  type="text"
                  value={f40BindingKey}
                  onChange={(e) => setF40BindingKey(e.target.value)}
                  placeholder="meridian-p1-binding-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f40-platform-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Platform ID
                </label>
                <select
                  id="f40-platform-id"
                  value={f40PlatformId}
                  onChange={(e) =>
                    setF40PlatformId(e.target.value as F40PlatformId)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="P1">P1</option>
                  <option value="P2">P2</option>
                  <option value="P5">P5</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f40-binding-status"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Binding Status
                </label>
                <select
                  id="f40-binding-status"
                  value={f40BindingStatus}
                  onChange={(e) =>
                    setF40BindingStatus(e.target.value as F40BindingStatus)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="standalone">standalone</option>
                  <option value="bound">bound</option>
                  <option value="degraded">degraded</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f40-fallback-timeout-ms"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Fallback Timeout (ms)
                </label>
                <input
                  id="f40-fallback-timeout-ms"
                  type="number"
                  min={1}
                  step={1}
                  value={f40FallbackTimeoutMs}
                  onChange={(e) => setF40FallbackTimeoutMs(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <label
                htmlFor="gf-idempotency-key"
                className="mb-1 block text-xs font-medium text-neutral-600"
              >
                Optional Idempotency-Key
              </label>
              <input
                id="gf-idempotency-key"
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
                  const nextStatus = getGlobalFederationNextToggleStatus(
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
