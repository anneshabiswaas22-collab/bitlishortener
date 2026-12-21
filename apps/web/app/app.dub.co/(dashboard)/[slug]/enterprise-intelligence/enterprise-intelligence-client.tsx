"use client";

import { useState, useEffect, useCallback } from "react";
import {
  ENTERPRISE_INTELLIGENCE_ENDPOINTS,
  buildF26CreatePayload,
  buildF27CreatePayload,
  buildF28CreatePayload,
  buildF29CreatePayload,
  buildF30CreatePayload,
  buildEnterpriseIntelligencePatchPayload,
  getEnterpriseIntelligenceNextToggleStatus,
  type Batch6FeatureKey,
  type F26EmailDirection,
  type F27MappedRole,
  type F27SsoProtocol,
  type F28EntityType,
  type F29VoiceCodec,
} from "./enterprise-intelligence-payloads";

export interface EnterpriseIntelligenceClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface IntelligenceFeatureTabConfig {
  key: Batch6FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface IntelligenceRecord {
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

const FEATURE_TABS: ReadonlyArray<IntelligenceFeatureTabConfig> = [
  {
    key: "r29-f26",
    code: "R29-F26",
    label: "Email Edge",
    shortLabel: "Email Edge",
    endpoint: ENTERPRISE_INTELLIGENCE_ENDPOINTS["r29-f26"],
    description:
      "Configure R25 branded email edge routing, DKIM selectors, and inbound/outbound reply pipelines.",
    emptySummary: "R25 branded email edge and inbound reply pipe records",
  },
  {
    key: "r29-f27",
    code: "R29-F27",
    label: "SSO/SCIM",
    shortLabel: "SSO/SCIM",
    endpoint: ENTERPRISE_INTELLIGENCE_ENDPOINTS["r29-f27"],
    description:
      "Manage SSO/SAML/OIDC identity provider connections, SCIM group mappings, and immutable audit logs.",
    emptySummary: "SSO/SAML/OIDC and SCIM group mapping records",
  },
  {
    key: "r29-f28",
    code: "R29-F28",
    label: "LightRAG Graph",
    shortLabel: "LightRAG Graph",
    endpoint: ENTERPRISE_INTELLIGENCE_ENDPOINTS["r29-f28"],
    description:
      "Curate R42 LightRAG multi-hop knowledge graph entities, hop depths, and related key edges.",
    emptySummary: "R42 LightRAG multi-hop context enrichment entities",
  },
  {
    key: "r29-f29",
    code: "R29-F29",
    label: "Voice TTS/VAD",
    shortLabel: "Voice TTS/VAD",
    endpoint: ENTERPRISE_INTELLIGENCE_ENDPOINTS["r29-f29"],
    description:
      "Provision R02 multilingual TTS and R10 voice command mode sessions with codec and VAD controls.",
    emptySummary: "R02 multilingual TTS and R10 voice command mode sessions",
  },
  {
    key: "r29-f30",
    code: "R29-F30",
    label: "Neural OCR",
    shortLabel: "Neural OCR",
    endpoint: ENTERPRISE_INTELLIGENCE_ENDPOINTS["r29-f30"],
    description:
      "Track R34 neural OCR and R43 attachment ingestion jobs with confidence scores and table detection.",
    emptySummary: "R34 neural OCR and R43 attachment ingestion jobs",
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

function normalizeRecord(raw: unknown, index: number): IntelligenceRecord {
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
      "messageId",
      "connectionId",
      "entityId",
      "sessionId",
      "jobId",
      "recordId",
    ],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "messageKey",
      "connectionKey",
      "entityKey",
      "sessionKey",
      "jobKey",
      "label",
      "subject",
      "sourceFileName",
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
      "senderDomain",
      "issuerUrl",
      "entityType",
      "locale",
      "sourceFileName",
      "promptText",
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
  records: IntelligenceRecord[];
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
    "messages",
    "connections",
    "entities",
    "sessions",
    "jobs",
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
        "Authentication required (401). Please sign in to manage enterprise intelligence resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this enterprise intelligence operation.",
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
        "Service temporarily degraded or unavailable (503). Enterprise intelligence is running in fallback mode.",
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

export function EnterpriseIntelligenceClient({
  workspaceSlug,
  workspaceId,
}: EnterpriseIntelligenceClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch6FeatureKey>("r29-f26");
  const [records, setRecords] = useState<IntelligenceRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F26: Email Edge
  const [f26MessageKey, setF26MessageKey] = useState<string>("");
  const [f26SenderDomain, setF26SenderDomain] = useState<string>("");
  const [f26DkimSelector, setF26DkimSelector] = useState<string>("s1");
  const [f26Direction, setF26Direction] =
    useState<F26EmailDirection>("outbound");
  const [f26Subject, setF26Subject] = useState<string>("");
  const [f26Recipient, setF26Recipient] = useState<string>("");

  // F27: SSO/SCIM
  const [f27ConnectionKey, setF27ConnectionKey] = useState<string>("");
  const [f27Protocol, setF27Protocol] = useState<F27SsoProtocol>("oidc");
  const [f27ScimGroupId, setF27ScimGroupId] = useState<string>("");
  const [f27MappedRole, setF27MappedRole] = useState<F27MappedRole>("member");
  const [f27IssuerUrl, setF27IssuerUrl] = useState<string>("");

  // F28: LightRAG Graph
  const [f28EntityKey, setF28EntityKey] = useState<string>("");
  const [f28EntityType, setF28EntityType] = useState<F28EntityType>("concept");
  const [f28HopDepth, setF28HopDepth] = useState<string>("2");
  const [f28Label, setF28Label] = useState<string>("");
  const [f28RelatedKeys, setF28RelatedKeys] = useState<string>("");

  // F29: Voice TTS/VAD
  const [f29SessionKey, setF29SessionKey] = useState<string>("");
  const [f29Locale, setF29Locale] = useState<string>("en-US");
  const [f29Codec, setF29Codec] = useState<F29VoiceCodec>("opus");
  const [f29VadEnabled, setF29VadEnabled] = useState<boolean>(true);
  const [f29PromptText, setF29PromptText] = useState<string>("");

  // F30: Neural OCR
  const [f30JobKey, setF30JobKey] = useState<string>("");
  const [f30PageCount, setF30PageCount] = useState<string>("1");
  const [f30ConfidenceScore, setF30ConfidenceScore] = useState<string>("0.95");
  const [f30HasComplexTables, setF30HasComplexTables] =
    useState<boolean>(false);
  const [f30SourceFileName, setF30SourceFileName] = useState<string>("");

  let activeTab: IntelligenceFeatureTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f26") {
      if (
        f26MessageKey.trim().length === 0 ||
        f26SenderDomain.trim().length === 0 ||
        f26Recipient.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter a message key, sender domain, and recipient before creating.",
        });
        return;
      }
      const built = buildF26CreatePayload({
        workspaceId: resolvedWorkspaceId,
        messageKey: f26MessageKey,
        senderDomain: f26SenderDomain,
        dkimSelector: f26DkimSelector,
        direction: f26Direction,
        subject: f26Subject,
        recipient: f26Recipient,
      });
      payload = built;
      displayLabel = built.messageKey;
    } else if (activeTab.key === "r29-f27") {
      if (
        f27ConnectionKey.trim().length === 0 ||
        f27IssuerUrl.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a connection key and an issuer URL before creating.",
        });
        return;
      }
      const built = buildF27CreatePayload({
        workspaceId: resolvedWorkspaceId,
        connectionKey: f27ConnectionKey,
        protocol: f27Protocol,
        scimGroupId: f27ScimGroupId,
        mappedRole: f27MappedRole,
        issuerUrl: f27IssuerUrl,
      });
      payload = built;
      displayLabel = built.connectionKey;
    } else if (activeTab.key === "r29-f28") {
      if (f28EntityKey.trim().length === 0 || f28Label.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both an entity key and a label before creating.",
        });
        return;
      }
      const built = buildF28CreatePayload({
        workspaceId: resolvedWorkspaceId,
        entityKey: f28EntityKey,
        entityType: f28EntityType,
        hopDepth: f28HopDepth,
        label: f28Label,
        relatedKeys: f28RelatedKeys,
      });
      payload = built;
      displayLabel = built.entityKey;
    } else if (activeTab.key === "r29-f29") {
      if (
        f29SessionKey.trim().length === 0 ||
        f29PromptText.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a session key and prompt text before creating.",
        });
        return;
      }
      const built = buildF29CreatePayload({
        workspaceId: resolvedWorkspaceId,
        sessionKey: f29SessionKey,
        locale: f29Locale,
        codec: f29Codec,
        vadEnabled: f29VadEnabled,
        promptText: f29PromptText,
      });
      payload = built;
      displayLabel = built.sessionKey;
    } else {
      if (
        f30JobKey.trim().length === 0 ||
        f30SourceFileName.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a job key and a source file name before creating.",
        });
        return;
      }
      const built = buildF30CreatePayload({
        workspaceId: resolvedWorkspaceId,
        jobKey: f30JobKey,
        pageCount: f30PageCount,
        confidenceScore: f30ConfidenceScore,
        hasComplexTables: f30HasComplexTables,
        sourceFileName: f30SourceFileName,
      });
      payload = built;
      displayLabel = built.jobKey;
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
      if (activeTab.key === "r29-f26") {
        setF26MessageKey("");
        setF26Subject("");
        setF26Recipient("");
      } else if (activeTab.key === "r29-f27") {
        setF27ConnectionKey("");
        setF27ScimGroupId("");
        setF27IssuerUrl("");
      } else if (activeTab.key === "r29-f28") {
        setF28EntityKey("");
        setF28Label("");
        setF28RelatedKeys("");
      } else if (activeTab.key === "r29-f29") {
        setF29SessionKey("");
        setF29PromptText("");
      } else {
        setF30JobKey("");
        setF30SourceFileName("");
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
    f26Direction,
    f26DkimSelector,
    f26MessageKey,
    f26Recipient,
    f26SenderDomain,
    f26Subject,
    f27ConnectionKey,
    f27IssuerUrl,
    f27MappedRole,
    f27Protocol,
    f27ScimGroupId,
    f28EntityKey,
    f28EntityType,
    f28HopDepth,
    f28Label,
    f28RelatedKeys,
    f29Codec,
    f29Locale,
    f29PromptText,
    f29SessionKey,
    f29VadEnabled,
    f30ConfidenceScore,
    f30HasComplexTables,
    f30JobKey,
    f30PageCount,
    f30SourceFileName,
    fetchRecords,
    resolvedWorkspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: IntelligenceRecord) => {
      const nextStatus = getEnterpriseIntelligenceNextToggleStatus(
        record.status,
      );
      const patchPayload = buildEnterpriseIntelligencePatchPayload(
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
    async (record: IntelligenceRecord) => {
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
        aria-label="Enterprise Intelligence Modules"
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
          {activeTab.key === "r29-f26" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f26-message-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Message Key
                </label>
                <input
                  id="f26-message-key"
                  type="text"
                  value={f26MessageKey}
                  onChange={(e) => setF26MessageKey(e.target.value)}
                  placeholder="msg-welcome-001"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f26-sender-domain"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Sender Domain
                </label>
                <input
                  id="f26-sender-domain"
                  type="text"
                  value={f26SenderDomain}
                  onChange={(e) => setF26SenderDomain(e.target.value)}
                  placeholder="mail.example.com"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f26-dkim-selector"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  DKIM Selector
                </label>
                <input
                  id="f26-dkim-selector"
                  type="text"
                  value={f26DkimSelector}
                  onChange={(e) => setF26DkimSelector(e.target.value)}
                  placeholder="s1"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f26-direction"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Direction
                </label>
                <select
                  id="f26-direction"
                  value={f26Direction}
                  onChange={(e) =>
                    setF26Direction(e.target.value as F26EmailDirection)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="outbound">outbound</option>
                  <option value="inbound">inbound</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f26-subject"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Subject
                </label>
                <input
                  id="f26-subject"
                  type="text"
                  value={f26Subject}
                  onChange={(e) => setF26Subject(e.target.value)}
                  placeholder="Monthly performance summary"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f26-recipient"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Recipient
                </label>
                <input
                  id="f26-recipient"
                  type="email"
                  value={f26Recipient}
                  onChange={(e) => setF26Recipient(e.target.value)}
                  placeholder="ops@example.com"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f27" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f27-connection-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Connection Key
                </label>
                <input
                  id="f27-connection-key"
                  type="text"
                  value={f27ConnectionKey}
                  onChange={(e) => setF27ConnectionKey(e.target.value)}
                  placeholder="okta-prod-oidc"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f27-protocol"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Protocol
                </label>
                <select
                  id="f27-protocol"
                  value={f27Protocol}
                  onChange={(e) =>
                    setF27Protocol(e.target.value as F27SsoProtocol)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="oidc">oidc</option>
                  <option value="saml">saml</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f27-scim-group-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  SCIM Group ID
                </label>
                <input
                  id="f27-scim-group-id"
                  type="text"
                  value={f27ScimGroupId}
                  onChange={(e) => setF27ScimGroupId(e.target.value)}
                  placeholder="grp_eng_admins"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f27-mapped-role"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Mapped Role
                </label>
                <select
                  id="f27-mapped-role"
                  value={f27MappedRole}
                  onChange={(e) =>
                    setF27MappedRole(e.target.value as F27MappedRole)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="owner">owner</option>
                  <option value="member">member</option>
                  <option value="viewer">viewer</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f27-issuer-url"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Issuer URL
                </label>
                <input
                  id="f27-issuer-url"
                  type="url"
                  value={f27IssuerUrl}
                  onChange={(e) => setF27IssuerUrl(e.target.value)}
                  placeholder="https://idp.example.com/oauth2/default"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f28" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f28-entity-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Entity Key
                </label>
                <input
                  id="f28-entity-key"
                  type="text"
                  value={f28EntityKey}
                  onChange={(e) => setF28EntityKey(e.target.value)}
                  placeholder="ent-q4-campaign"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f28-entity-type"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Entity Type
                </label>
                <select
                  id="f28-entity-type"
                  value={f28EntityType}
                  onChange={(e) =>
                    setF28EntityType(e.target.value as F28EntityType)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="concept">concept</option>
                  <option value="link">link</option>
                  <option value="domain">domain</option>
                  <option value="campaign">campaign</option>
                  <option value="partner">partner</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f28-hop-depth"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Hop Depth (1-4)
                </label>
                <input
                  id="f28-hop-depth"
                  type="number"
                  min={1}
                  max={4}
                  step={1}
                  value={f28HopDepth}
                  onChange={(e) => setF28HopDepth(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f28-label"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Label
                </label>
                <input
                  id="f28-label"
                  type="text"
                  value={f28Label}
                  onChange={(e) => setF28Label(e.target.value)}
                  placeholder="Q4 Brand Launch"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f28-related-keys"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Related Keys (comma-separated)
                </label>
                <input
                  id="f28-related-keys"
                  type="text"
                  value={f28RelatedKeys}
                  onChange={(e) => setF28RelatedKeys(e.target.value)}
                  placeholder="link-hero, domain-main, partner-acme"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f29" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f29-session-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Session Key
                </label>
                <input
                  id="f29-session-key"
                  type="text"
                  value={f29SessionKey}
                  onChange={(e) => setF29SessionKey(e.target.value)}
                  placeholder="voice-sess-001"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f29-locale"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Locale
                </label>
                <input
                  id="f29-locale"
                  type="text"
                  value={f29Locale}
                  onChange={(e) => setF29Locale(e.target.value)}
                  placeholder="en-US"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f29-codec"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Codec
                </label>
                <select
                  id="f29-codec"
                  value={f29Codec}
                  onChange={(e) => setF29Codec(e.target.value as F29VoiceCodec)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="opus">opus</option>
                  <option value="pcm">pcm</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f29-prompt-text"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Prompt Text
                </label>
                <input
                  id="f29-prompt-text"
                  type="text"
                  value={f29PromptText}
                  onChange={(e) => setF29PromptText(e.target.value)}
                  placeholder="Summarize top performing short links today."
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f29-vad-enabled"
                    type="checkbox"
                    checked={f29VadEnabled}
                    onChange={(e) => setF29VadEnabled(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  VAD Enabled
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f30" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f30-job-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Job Key
                </label>
                <input
                  id="f30-job-key"
                  type="text"
                  value={f30JobKey}
                  onChange={(e) => setF30JobKey(e.target.value)}
                  placeholder="ocr-job-2026-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f30-source-file-name"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Source File Name
                </label>
                <input
                  id="f30-source-file-name"
                  type="text"
                  value={f30SourceFileName}
                  onChange={(e) => setF30SourceFileName(e.target.value)}
                  placeholder="invoice-q4.pdf"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f30-page-count"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Page Count (&gt;= 1)
                </label>
                <input
                  id="f30-page-count"
                  type="number"
                  min={1}
                  step={1}
                  value={f30PageCount}
                  onChange={(e) => setF30PageCount(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f30-confidence-score"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Confidence Score (0-1)
                </label>
                <input
                  id="f30-confidence-score"
                  type="number"
                  min={0}
                  max={1}
                  step="0.01"
                  value={f30ConfidenceScore}
                  onChange={(e) => setF30ConfidenceScore(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f30-has-complex-tables"
                    type="checkbox"
                    checked={f30HasComplexTables}
                    onChange={(e) => setF30HasComplexTables(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Has Complex Tables
                </label>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <label
                htmlFor="ei-idempotency-key"
                className="mb-1 block text-xs font-medium text-neutral-600"
              >
                Optional Idempotency-Key
              </label>
              <input
                id="ei-idempotency-key"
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
                  const nextStatus = getEnterpriseIntelligenceNextToggleStatus(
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
