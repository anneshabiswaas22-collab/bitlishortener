"use client";

import { useState, useEffect, useCallback } from "react";
import {
  PLATFORM_CORE_ENDPOINTS,
  buildF16CreatePayload,
  buildF17CreatePayload,
  buildF18CreatePayload,
  buildF19CreatePayload,
  buildF20CreatePayload,
  buildPlatformCorePatchPayload,
  getPlatformCoreNextToggleStatus,
  parseImporterRows,
  type Batch4FeatureKey,
  type F16Protocol,
  type F17StorageTier,
  type F18Classification,
  type F19SourceProvider,
  type F20PlanTier,
} from "./platform-core-payloads";

export interface PlatformCoreClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface CoreFeatureTabConfig {
  key: Batch4FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface CoreRecord {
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

const FEATURE_TABS: ReadonlyArray<CoreFeatureTabConfig> = [
  {
    key: "r29-f16",
    code: "R29-F16",
    label: "SDK & OpenAPI",
    shortLabel: "SDK & OpenAPI",
    endpoint: PLATFORM_CORE_ENDPOINTS["r29-f16"],
    description:
      "Freeze v1.0 OpenAPI and gRPC typed client SDK contracts with explicit versioned endpoint paths.",
    emptySummary: "Frozen OpenAPI/gRPC typed client SDK contracts",
  },
  {
    key: "r29-f17",
    code: "R29-F17",
    label: "Storage & Backups",
    shortLabel: "Storage & Backups",
    endpoint: PLATFORM_CORE_ENDPOINTS["r29-f17"],
    description:
      "Configure Postgres and object-store partitioning tiers, retention windows, and snapshot references.",
    emptySummary: "Postgres partitioning and object-store backup policies",
  },
  {
    key: "r29-f18",
    code: "R29-F18",
    label: "E2EE Vault",
    shortLabel: "E2EE Vault",
    endpoint: PLATFORM_CORE_ENDPOINTS["r29-f18"],
    description:
      "Store zero-knowledge end-to-end encrypted vault secrets with strict data classification controls.",
    emptySummary: "R08 zero-knowledge E2EE sensitive vault records",
  },
  {
    key: "r29-f19",
    code: "R29-F19",
    label: "Importer & Templates",
    shortLabel: "Importer & Templates",
    endpoint: PLATFORM_CORE_ENDPOINTS["r29-f19"],
    description:
      "Run zero-friction link migrations from Bitly, Rebrandly, Dub, CSV, or JSON using interactive templates.",
    emptySummary: "Zero-friction migration imports and interactive templates",
  },
  {
    key: "r29-f20",
    code: "R29-F20",
    label: "Billing & Metering",
    shortLabel: "Billing & Metering",
    endpoint: PLATFORM_CORE_ENDPOINTS["r29-f20"],
    description:
      "Track Stripe usage metering counters, plan tiers, billable unit volumes, and per-unit pricing.",
    emptySummary: "Stripe usage metering and self-serve billing records",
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

function normalizeRecord(raw: unknown, index: number): CoreRecord {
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
      "contractId",
      "partitionId",
      "vaultId",
      "secretId",
      "importId",
      "meterId",
      "recordId",
    ],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "contractKey",
      "partitionKey",
      "secretSlug",
      "templateSlug",
      "meterName",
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
      "protocol",
      "storageTier",
      "classification",
      "sourceProvider",
      "planTier",
      "specVersion",
      "snapshotRef",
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
  records: CoreRecord[];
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
    "contracts",
    "partitions",
    "secrets",
    "imports",
    "meters",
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
        "Authentication required (401). Please sign in to manage platform core resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this platform core operation.",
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
        "Service temporarily degraded or unavailable (503). Platform core is running in fallback mode.",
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

export function PlatformCoreClient({
  workspaceSlug,
  workspaceId,
}: PlatformCoreClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch4FeatureKey>("r29-f16");
  const [records, setRecords] = useState<CoreRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F16: SDK & OpenAPI
  const [f16ContractKey, setF16ContractKey] = useState<string>("");
  const [f16SpecVersion, setF16SpecVersion] = useState<string>("1.0.0");
  const [f16Protocol, setF16Protocol] = useState<F16Protocol>("openapi_3_1");
  const [f16PathsText, setF16PathsText] = useState<string>(
    "/api/v2/links\n/api/v2/analytics",
  );

  // F17: Storage & Backups
  const [f17PartitionKey, setF17PartitionKey] = useState<string>("");
  const [f17StorageTier, setF17StorageTier] = useState<F17StorageTier>("hot");
  const [f17RetentionDays, setF17RetentionDays] = useState<string>("90");
  const [f17SnapshotRef, setF17SnapshotRef] = useState<string>("");

  // F18: E2EE Vault
  const [f18SecretSlug, setF18SecretSlug] = useState<string>("");
  const [f18Plaintext, setF18Plaintext] = useState<string>("");
  const [f18Classification, setF18Classification] =
    useState<F18Classification>("confidential");

  // F19: Importer & Templates
  const [f19SourceProvider, setF19SourceProvider] =
    useState<F19SourceProvider>("csv");
  const [f19TemplateSlug, setF19TemplateSlug] = useState<string>("");
  const [f19RowsText, setF19RowsText] = useState<string>(
    "launch-2026,https://example.com/launch",
  );

  // F20: Billing & Metering
  const [f20MeterName, setF20MeterName] = useState<string>("");
  const [f20PlanTier, setF20PlanTier] = useState<F20PlanTier>("pro");
  const [f20Units, setF20Units] = useState<string>("1000");
  const [f20UnitPriceCents, setF20UnitPriceCents] = useState<string>("5");

  let activeTab: CoreFeatureTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f16") {
      if (f16ContractKey.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a contract key before creating.",
        });
        return;
      }
      const built = buildF16CreatePayload({
        contractKey: f16ContractKey,
        specVersion: f16SpecVersion,
        protocol: f16Protocol,
        paths: f16PathsText,
      });
      payload = built;
      displayLabel = built.contractKey;
    } else if (activeTab.key === "r29-f17") {
      if (
        f17PartitionKey.trim().length === 0 ||
        f17SnapshotRef.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a partition key and a snapshot reference.",
        });
        return;
      }
      const built = buildF17CreatePayload({
        partitionKey: f17PartitionKey,
        storageTier: f17StorageTier,
        retentionDays: f17RetentionDays,
        snapshotRef: f17SnapshotRef,
      });
      payload = built;
      displayLabel = built.partitionKey;
    } else if (activeTab.key === "r29-f18") {
      if (
        f18SecretSlug.trim().length === 0 ||
        f18Plaintext.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a secret slug and a plaintext value to encrypt.",
        });
        return;
      }
      const built = buildF18CreatePayload({
        secretSlug: f18SecretSlug,
        plaintext: f18Plaintext,
        classification: f18Classification,
      });
      payload = built;
      displayLabel = built.secretSlug;
    } else if (activeTab.key === "r29-f19") {
      const parsedRows = parseImporterRows(f19RowsText);
      if (f19TemplateSlug.trim().length === 0 || parsedRows.length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter a template slug and at least one valid shortKey,destinationUrl row.",
        });
        return;
      }
      const built = buildF19CreatePayload({
        sourceProvider: f19SourceProvider,
        templateSlug: f19TemplateSlug,
        rows: parsedRows,
      });
      payload = built;
      displayLabel = built.templateSlug;
    } else {
      if (f20MeterName.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a meter name before creating.",
        });
        return;
      }
      const built = buildF20CreatePayload({
        meterName: f20MeterName,
        planTier: f20PlanTier,
        units: f20Units,
        unitPriceCents: f20UnitPriceCents,
      });
      payload = built;
      displayLabel = built.meterName;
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

      if (activeTab.key === "r29-f16") {
        setF16ContractKey("");
      } else if (activeTab.key === "r29-f17") {
        setF17PartitionKey("");
        setF17SnapshotRef("");
      } else if (activeTab.key === "r29-f18") {
        setF18SecretSlug("");
        setF18Plaintext("");
      } else if (activeTab.key === "r29-f19") {
        setF19TemplateSlug("");
      } else {
        setF20MeterName("");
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
    f16ContractKey,
    f16PathsText,
    f16Protocol,
    f16SpecVersion,
    f17PartitionKey,
    f17RetentionDays,
    f17SnapshotRef,
    f17StorageTier,
    f18Classification,
    f18Plaintext,
    f18SecretSlug,
    f19RowsText,
    f19SourceProvider,
    f19TemplateSlug,
    f20MeterName,
    f20PlanTier,
    f20UnitPriceCents,
    f20Units,
    fetchRecords,
  ]);

  const handleToggleStatus = useCallback(
    async (record: CoreRecord) => {
      const nextStatus = getPlatformCoreNextToggleStatus(record.status);
      setMutatingId(record.id);
      setErrorState(null);
      setSuccessMessage(null);

      const patchPayload = buildPlatformCorePatchPayload(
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
    async (record: CoreRecord) => {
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
              Platform Core Control Plane
            </h1>
            <span
              className={
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium " +
                healthBadgeClass
              }
              data-testid="platform-core-health-badge"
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
            · Batch 4 SDK &amp; OpenAPI, Storage &amp; Backups, E2EE Vault,
            Importer &amp; Templates, and Billing &amp; Metering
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
        aria-label="Platform Core Modules"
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
            {activeTab.key === "r29-f16" && (
              <>
                <div>
                  <label
                    htmlFor="f16-contract-key"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Contract Key
                  </label>
                  <input
                    id="f16-contract-key"
                    type="text"
                    value={f16ContractKey}
                    onChange={(e) => setF16ContractKey(e.target.value)}
                    placeholder="links-public-v1"
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f16-spec-version"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Spec Version
                  </label>
                  <input
                    id="f16-spec-version"
                    type="text"
                    value={f16SpecVersion}
                    onChange={(e) => setF16SpecVersion(e.target.value)}
                    placeholder="1.0.0"
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f16-protocol"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Protocol
                  </label>
                  <select
                    id="f16-protocol"
                    value={f16Protocol}
                    onChange={(e) =>
                      setF16Protocol(e.target.value as F16Protocol)
                    }
                    className={selectClassName}
                  >
                    <option value="openapi">openapi</option>
                    <option value="grpc">grpc</option>
                    <option value="dual">dual</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="f16-paths"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Contract Paths (one per line or comma-separated)
                  </label>
                  <textarea
                    id="f16-paths"
                    rows={3}
                    value={f16PathsText}
                    onChange={(e) => setF16PathsText(e.target.value)}
                    placeholder="/api/v2/links"
                    className={inputClassName + " font-mono text-xs"}
                  />
                </div>
              </>
            )}

            {activeTab.key === "r29-f17" && (
              <>
                <div>
                  <label
                    htmlFor="f17-partition-key"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Partition Key
                  </label>
                  <input
                    id="f17-partition-key"
                    type="text"
                    value={f17PartitionKey}
                    onChange={(e) => setF17PartitionKey(e.target.value)}
                    placeholder="clicks_2026_12"
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f17-storage-tier"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Storage Tier
                  </label>
                  <select
                    id="f17-storage-tier"
                    value={f17StorageTier}
                    onChange={(e) =>
                      setF17StorageTier(e.target.value as F17StorageTier)
                    }
                    className={selectClassName}
                  >
                    <option value="hot">hot</option>
                    <option value="warm">warm</option>
                    <option value="cold">cold</option>
                    <option value="archive">archive</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="f17-retention-days"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Retention Days
                  </label>
                  <input
                    id="f17-retention-days"
                    type="number"
                    min={1}
                    value={f17RetentionDays}
                    onChange={(e) => setF17RetentionDays(e.target.value)}
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f17-snapshot-ref"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Snapshot Reference
                  </label>
                  <input
                    id="f17-snapshot-ref"
                    type="text"
                    value={f17SnapshotRef}
                    onChange={(e) => setF17SnapshotRef(e.target.value)}
                    placeholder="s3://backups/postgres/clicks-2026-12.snap"
                    required
                    className={inputClassName + " font-mono text-xs"}
                  />
                </div>
              </>
            )}

            {activeTab.key === "r29-f18" && (
              <>
                <div>
                  <label
                    htmlFor="f18-secret-slug"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Secret Slug
                  </label>
                  <input
                    id="f18-secret-slug"
                    type="text"
                    value={f18SecretSlug}
                    onChange={(e) => setF18SecretSlug(e.target.value)}
                    placeholder="webhook-signing-material"
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f18-plaintext"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Plaintext Secret
                  </label>
                  <input
                    id="f18-plaintext"
                    type="password"
                    autoComplete="off"
                    value={f18Plaintext}
                    onChange={(e) => setF18Plaintext(e.target.value)}
                    placeholder="Enter sensitive value to encrypt"
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f18-classification"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Classification
                  </label>
                  <select
                    id="f18-classification"
                    value={f18Classification}
                    onChange={(e) =>
                      setF18Classification(e.target.value as F18Classification)
                    }
                    className={selectClassName}
                  >
                    <option value="confidential">confidential</option>
                    <option value="restricted">restricted</option>
                    <option value="pii">pii</option>
                  </select>
                </div>
              </>
            )}

            {activeTab.key === "r29-f19" && (
              <>
                <div>
                  <label
                    htmlFor="f19-source-provider"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Source Provider
                  </label>
                  <select
                    id="f19-source-provider"
                    value={f19SourceProvider}
                    onChange={(e) =>
                      setF19SourceProvider(e.target.value as F19SourceProvider)
                    }
                    className={selectClassName}
                  >
                    <option value="bitly">bitly</option>
                    <option value="rebrandly">rebrandly</option>
                    <option value="dub">dub</option>
                    <option value="csv">csv</option>
                    <option value="json">json</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="f19-template-slug"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Template Slug
                  </label>
                  <input
                    id="f19-template-slug"
                    type="text"
                    value={f19TemplateSlug}
                    onChange={(e) => setF19TemplateSlug(e.target.value)}
                    placeholder="q4-campaign-import"
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f19-rows"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Import Rows (shortKey,destinationUrl per line)
                  </label>
                  <textarea
                    id="f19-rows"
                    rows={3}
                    value={f19RowsText}
                    onChange={(e) => setF19RowsText(e.target.value)}
                    placeholder="promo,https://example.com/promo"
                    required
                    className={inputClassName + " font-mono text-xs"}
                  />
                </div>
              </>
            )}

            {activeTab.key === "r29-f20" && (
              <>
                <div>
                  <label
                    htmlFor="f20-meter-name"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Meter Name
                  </label>
                  <input
                    id="f20-meter-name"
                    type="text"
                    value={f20MeterName}
                    onChange={(e) => setF20MeterName(e.target.value)}
                    placeholder="link.clicks.monthly"
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f20-plan-tier"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Plan Tier
                  </label>
                  <select
                    id="f20-plan-tier"
                    value={f20PlanTier}
                    onChange={(e) =>
                      setF20PlanTier(e.target.value as F20PlanTier)
                    }
                    className={selectClassName}
                  >
                    <option value="free">free</option>
                    <option value="pro">pro</option>
                    <option value="business">business</option>
                    <option value="enterprise">enterprise</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="f20-units"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Units
                  </label>
                  <input
                    id="f20-units"
                    type="number"
                    min={0}
                    value={f20Units}
                    onChange={(e) => setF20Units(e.target.value)}
                    required
                    className={inputClassName}
                  />
                </div>
                <div>
                  <label
                    htmlFor="f20-unit-price-cents"
                    className="mb-1 block text-xs font-medium text-neutral-700"
                  >
                    Unit Price (cents)
                  </label>
                  <input
                    id="f20-unit-price-cents"
                    type="number"
                    min={0}
                    value={f20UnitPriceCents}
                    onChange={(e) => setF20UnitPriceCents(e.target.value)}
                    required
                    className={inputClassName}
                  />
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="platform-core-idempotency"
                className="mb-1 block text-xs font-medium text-neutral-700"
              >
                Idempotency-Key (optional)
              </label>
              <input
                id="platform-core-idempotency"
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
                const nextStatus = getPlatformCoreNextToggleStatus(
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

export default PlatformCoreClient;
