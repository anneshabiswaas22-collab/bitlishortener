"use client";

import { useState, useEffect, useCallback } from "react";
import {
  LIFECYCLE_GOVERNANCE_ENDPOINTS,
  buildF61CreatePayload,
  buildF62CreatePayload,
  buildF63CreatePayload,
  buildF64CreatePayload,
  buildF65CreatePayload,
  buildLifecycleGovernancePatchPayload,
  getLifecycleGovernanceNextToggleStatus,
  type Batch13FeatureKey,
  type F61Channel,
  type F61TriggerEvent,
  type F62CheckCadence,
  type F62FallbackMode,
  type F63CasePolicy,
  type F63EnforcementMode,
  type F64AssetChannel,
  type F64VisibilityScope,
  type F65AccessScope,
  type F65GeoMode,
} from "./lifecycle-governance-payloads";

export interface LifecycleGovernanceClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface LifecycleGovernanceTabConfig {
  key: Batch13FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface LifecycleGovernanceRecord {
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

const FEATURE_TABS: ReadonlyArray<LifecycleGovernanceTabConfig> = [
  {
    key: "r29-f61",
    code: "R29-F61",
    label: "Automated Partner Onboarding & R25 Drip Sequences",
    shortLabel: "Onboarding Drips",
    endpoint: LIFECYCLE_GOVERNANCE_ENDPOINTS["r29-f61"],
    description:
      "Automate partner onboarding journeys with R25 drip sequences across email, in-app, Slack, and webhook channels.",
    emptySummary: "automated partner onboarding and R25 drip sequences",
  },
  {
    key: "r29-f62",
    code: "R29-F62",
    label: "Link Rot Monitor & Auto-Fallback",
    shortLabel: "Link Rot Monitor",
    endpoint: LIFECYCLE_GOVERNANCE_ENDPOINTS["r29-f62"],
    description:
      "Continuously probe destination URLs for broken links and trigger automatic fallback redirects with recovery restore.",
    emptySummary: "link rot monitor and broken-destination auto-fallback rules",
  },
  {
    key: "r29-f63",
    code: "R29-F63",
    label: "UTM Governance, Taxonomy Enforcer & Cleaner",
    shortLabel: "UTM Governance",
    endpoint: LIFECYCLE_GOVERNANCE_ENDPOINTS["r29-f63"],
    description:
      "Enforce canonical UTM taxonomies, case normalization, allowed source lists, and automatic cleaning of unknown parameters.",
    emptySummary: "UTM governance taxonomy enforcement and cleaner policies",
  },
  {
    key: "r29-f64",
    code: "R29-F64",
    label: "Cross-Channel Partner Asset & Swipe File Kit",
    shortLabel: "Asset Swipe Kits",
    endpoint: LIFECYCLE_GOVERNANCE_ENDPOINTS["r29-f64"],
    description:
      "Curate cross-channel partner swipe-file kits with brand tokens, visibility tiers, and auto-embedded tracking links.",
    emptySummary: "cross-channel partner asset and swipe file kits",
  },
  {
    key: "r29-f65",
    code: "R29-F65",
    label: "Password-Protected, Expiring & Geofenced Links",
    shortLabel: "Protected Links",
    endpoint: LIFECYCLE_GOVERNANCE_ENDPOINTS["r29-f65"],
    description:
      "Apply password gates, expiry windows, click caps, and ISO country allow/deny geofencing to sensitive short links.",
    emptySummary: "password-protected, expiring, and geofenced link policies",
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

function normalizeRecord(
  raw: unknown,
  index: number,
): LifecycleGovernanceRecord {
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
    ["id", "sequenceId", "monitorId", "policyId", "kitId", "recordId"],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "sequenceKey",
      "monitorKey",
      "policyKey",
      "kitSlug",
      "kitTitle",
      "targetLinkId",
      "linkPattern",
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
      "triggerEvent",
      "channel",
      "fallbackUrl",
      "fallbackMode",
      "enforcementMode",
      "visibilityScope",
      "accessScope",
      "geoMode",
      "targetLinkId",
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
  records: LifecycleGovernanceRecord[];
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
    "sequences",
    "monitors",
    "policies",
    "kits",
    "links",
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
        "Authentication required (401). Please sign in to manage lifecycle governance resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this lifecycle governance operation.",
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
        "Service temporarily degraded or unavailable (503). Lifecycle governance is running in fallback mode.",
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

export function LifecycleGovernanceClient({
  workspaceSlug,
  workspaceId,
}: LifecycleGovernanceClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch13FeatureKey>("r29-f61");
  const [records, setRecords] = useState<LifecycleGovernanceRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F61: Automated Partner Onboarding & R25 Drip Sequences
  const [f61SequenceKey, setF61SequenceKey] = useState<string>("");
  const [f61ProgramId, setF61ProgramId] = useState<string>("");
  const [f61Channel, setF61Channel] = useState<F61Channel>("email");
  const [f61TriggerEvent, setF61TriggerEvent] =
    useState<F61TriggerEvent>("partner_approved");
  const [f61StepCount, setF61StepCount] = useState<string>("4");
  const [f61InitialDelayHours, setF61InitialDelayHours] =
    useState<string>("24");
  const [f61StopOnActivation, setF61StopOnActivation] = useState<boolean>(true);

  // F62: Link Rot Monitor & Broken-Destination Auto-Fallback
  const [f62MonitorKey, setF62MonitorKey] = useState<string>("");
  const [f62LinkPattern, setF62LinkPattern] = useState<string>("");
  const [f62FallbackUrl, setF62FallbackUrl] = useState<string>("");
  const [f62CheckCadence, setF62CheckCadence] =
    useState<F62CheckCadence>("every_6h");
  const [f62FallbackMode, setF62FallbackMode] =
    useState<F62FallbackMode>("redirect_302");
  const [f62FailureThreshold, setF62FailureThreshold] = useState<string>("3");
  const [f62AutoRestoreOnRecovery, setF62AutoRestoreOnRecovery] =
    useState<boolean>(true);

  // F63: UTM Governance, Taxonomy Enforcer & Cleaner
  const [f63PolicyKey, setF63PolicyKey] = useState<string>("");
  const [f63EnforcementMode, setF63EnforcementMode] =
    useState<F63EnforcementMode>("auto_clean");
  const [f63CasePolicy, setF63CasePolicy] =
    useState<F63CasePolicy>("lowercase");
  const [f63RequiredParams, setF63RequiredParams] = useState<string>(
    "utm_source,utm_medium,utm_campaign",
  );
  const [f63AllowedSources, setF63AllowedSources] = useState<string>(
    "partner,email,social,paid_search",
  );
  const [f63StripUnknownParams, setF63StripUnknownParams] =
    useState<boolean>(true);
  const [f63MaxValueLength, setF63MaxValueLength] = useState<string>("128");

  // F64: Cross-Channel Partner Asset & Swipe File Kit
  const [f64KitSlug, setF64KitSlug] = useState<string>("");
  const [f64KitTitle, setF64KitTitle] = useState<string>("");
  const [f64Channel, setF64Channel] = useState<F64AssetChannel>("social");
  const [f64VisibilityScope, setF64VisibilityScope] =
    useState<F64VisibilityScope>("all_partners");
  const [f64AssetCount, setF64AssetCount] = useState<string>("10");
  const [f64BrandTokens, setF64BrandTokens] = useState<string>(
    "logo_light,palette_primary,copy_pack",
  );
  const [f64AutoEmbedTrackingLinks, setF64AutoEmbedTrackingLinks] =
    useState<boolean>(true);

  // F65: Password-Protected, Expiring & Geofenced Links
  const [f65PolicyKey, setF65PolicyKey] = useState<string>("");
  const [f65TargetLinkId, setF65TargetLinkId] = useState<string>("");
  const [f65AccessScope, setF65AccessScope] =
    useState<F65AccessScope>("password_and_geo");
  const [f65GeoMode, setF65GeoMode] = useState<F65GeoMode>("allow_list");
  const [f65CountryCodes, setF65CountryCodes] = useState<string>("US,CA,GB");
  const [f65ExpiryHours, setF65ExpiryHours] = useState<string>("168");
  const [f65PasswordRequired, setF65PasswordRequired] = useState<boolean>(true);
  const [f65MaxClicks, setF65MaxClicks] = useState<string>("1000");

  let activeTab: LifecycleGovernanceTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f61") {
      if (
        f61SequenceKey.trim().length === 0 ||
        f61ProgramId.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a sequence key and a program ID before creating.",
        });
        return;
      }
      const built = buildF61CreatePayload({
        workspaceId: resolvedWorkspaceId,
        sequenceKey: f61SequenceKey,
        programId: f61ProgramId,
        channel: f61Channel,
        triggerEvent: f61TriggerEvent,
        stepCount: f61StepCount,
        initialDelayHours: f61InitialDelayHours,
        stopOnActivation: f61StopOnActivation,
      });
      payload = built;
      displayLabel = built.sequenceKey;
    } else if (activeTab.key === "r29-f62") {
      if (
        f62MonitorKey.trim().length === 0 ||
        f62LinkPattern.trim().length === 0 ||
        f62FallbackUrl.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter monitor key, link pattern, and fallback URL before creating.",
        });
        return;
      }
      const built = buildF62CreatePayload({
        workspaceId: resolvedWorkspaceId,
        monitorKey: f62MonitorKey,
        linkPattern: f62LinkPattern,
        fallbackUrl: f62FallbackUrl,
        checkCadence: f62CheckCadence,
        fallbackMode: f62FallbackMode,
        failureThreshold: f62FailureThreshold,
        autoRestoreOnRecovery: f62AutoRestoreOnRecovery,
      });
      payload = built;
      displayLabel = built.monitorKey;
    } else if (activeTab.key === "r29-f63") {
      if (f63PolicyKey.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a policy key before creating.",
        });
        return;
      }
      const built = buildF63CreatePayload({
        workspaceId: resolvedWorkspaceId,
        policyKey: f63PolicyKey,
        enforcementMode: f63EnforcementMode,
        casePolicy: f63CasePolicy,
        requiredParams: f63RequiredParams,
        allowedSources: f63AllowedSources,
        stripUnknownParams: f63StripUnknownParams,
        maxValueLength: f63MaxValueLength,
      });
      payload = built;
      displayLabel = built.policyKey;
    } else if (activeTab.key === "r29-f64") {
      if (f64KitSlug.trim().length === 0 || f64KitTitle.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a kit slug and a kit title before creating.",
        });
        return;
      }
      const built = buildF64CreatePayload({
        workspaceId: resolvedWorkspaceId,
        kitSlug: f64KitSlug,
        kitTitle: f64KitTitle,
        channel: f64Channel,
        visibilityScope: f64VisibilityScope,
        assetCount: f64AssetCount,
        brandTokens: f64BrandTokens,
        autoEmbedTrackingLinks: f64AutoEmbedTrackingLinks,
      });
      payload = built;
      displayLabel = built.kitSlug;
    } else {
      if (
        f65PolicyKey.trim().length === 0 ||
        f65TargetLinkId.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a policy key and a target link ID before creating.",
        });
        return;
      }
      const built = buildF65CreatePayload({
        workspaceId: resolvedWorkspaceId,
        policyKey: f65PolicyKey,
        targetLinkId: f65TargetLinkId,
        accessScope: f65AccessScope,
        geoMode: f65GeoMode,
        countryCodes: f65CountryCodes,
        expiryHours: f65ExpiryHours,
        passwordRequired: f65PasswordRequired,
        maxClicks: f65MaxClicks,
      });
      payload = built;
      displayLabel = built.policyKey;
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
      if (activeTab.key === "r29-f61") {
        setF61SequenceKey("");
        setF61ProgramId("");
      } else if (activeTab.key === "r29-f62") {
        setF62MonitorKey("");
        setF62LinkPattern("");
        setF62FallbackUrl("");
      } else if (activeTab.key === "r29-f63") {
        setF63PolicyKey("");
      } else if (activeTab.key === "r29-f64") {
        setF64KitSlug("");
        setF64KitTitle("");
      } else {
        setF65PolicyKey("");
        setF65TargetLinkId("");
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
    f61Channel,
    f61InitialDelayHours,
    f61ProgramId,
    f61SequenceKey,
    f61StepCount,
    f61StopOnActivation,
    f61TriggerEvent,
    f62AutoRestoreOnRecovery,
    f62CheckCadence,
    f62FailureThreshold,
    f62FallbackMode,
    f62FallbackUrl,
    f62LinkPattern,
    f62MonitorKey,
    f63AllowedSources,
    f63CasePolicy,
    f63EnforcementMode,
    f63MaxValueLength,
    f63PolicyKey,
    f63RequiredParams,
    f63StripUnknownParams,
    f64AssetCount,
    f64AutoEmbedTrackingLinks,
    f64BrandTokens,
    f64Channel,
    f64KitSlug,
    f64KitTitle,
    f64VisibilityScope,
    f65AccessScope,
    f65CountryCodes,
    f65ExpiryHours,
    f65GeoMode,
    f65MaxClicks,
    f65PasswordRequired,
    f65PolicyKey,
    f65TargetLinkId,
    fetchRecords,
    resolvedWorkspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: LifecycleGovernanceRecord) => {
      const nextStatus = getLifecycleGovernanceNextToggleStatus(record.status);
      const patchPayload = buildLifecycleGovernancePatchPayload(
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
    async (record: LifecycleGovernanceRecord) => {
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
        aria-label="Lifecycle Governance Modules"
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
          {activeTab.key === "r29-f61" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f61-sequence-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Sequence Key
                </label>
                <input
                  id="f61-sequence-key"
                  type="text"
                  value={f61SequenceKey}
                  onChange={(e) => setF61SequenceKey(e.target.value)}
                  placeholder="onboard-r25-welcome"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f61-program-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Program ID
                </label>
                <input
                  id="f61-program-id"
                  type="text"
                  value={f61ProgramId}
                  onChange={(e) => setF61ProgramId(e.target.value)}
                  placeholder="prg_01example"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f61-channel"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Channel
                </label>
                <select
                  id="f61-channel"
                  value={f61Channel}
                  onChange={(e) => setF61Channel(e.target.value as F61Channel)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="email">email</option>
                  <option value="in_app">in_app</option>
                  <option value="slack">slack</option>
                  <option value="webhook">webhook</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f61-trigger-event"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Trigger Event
                </label>
                <select
                  id="f61-trigger-event"
                  value={f61TriggerEvent}
                  onChange={(e) =>
                    setF61TriggerEvent(e.target.value as F61TriggerEvent)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="partner_approved">partner_approved</option>
                  <option value="first_click_missing">
                    first_click_missing
                  </option>
                  <option value="milestone_reached">milestone_reached</option>
                  <option value="dormant_30d">dormant_30d</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f61-step-count"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Step Count (1-20)
                </label>
                <input
                  id="f61-step-count"
                  type="number"
                  min={1}
                  max={20}
                  step={1}
                  value={f61StepCount}
                  onChange={(e) => setF61StepCount(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f61-initial-delay"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Initial Delay (hours)
                </label>
                <input
                  id="f61-initial-delay"
                  type="number"
                  min={0}
                  max={720}
                  step={1}
                  value={f61InitialDelayHours}
                  onChange={(e) => setF61InitialDelayHours(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f61-stop-on-activation"
                    type="checkbox"
                    checked={f61StopOnActivation}
                    onChange={(e) => setF61StopOnActivation(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Stop Sequence on Partner Activation
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f62" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f62-monitor-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Monitor Key
                </label>
                <input
                  id="f62-monitor-key"
                  type="text"
                  value={f62MonitorKey}
                  onChange={(e) => setF62MonitorKey(e.target.value)}
                  placeholder="rot-guard-evergreen"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f62-link-pattern"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Link Pattern
                </label>
                <input
                  id="f62-link-pattern"
                  type="text"
                  value={f62LinkPattern}
                  onChange={(e) => setF62LinkPattern(e.target.value)}
                  placeholder="go.example.com/p/*"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f62-fallback-url"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Fallback URL
                </label>
                <input
                  id="f62-fallback-url"
                  type="url"
                  value={f62FallbackUrl}
                  onChange={(e) => setF62FallbackUrl(e.target.value)}
                  placeholder="https://example.com/fallback"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f62-check-cadence"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Check Cadence
                </label>
                <select
                  id="f62-check-cadence"
                  value={f62CheckCadence}
                  onChange={(e) =>
                    setF62CheckCadence(e.target.value as F62CheckCadence)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="hourly">hourly</option>
                  <option value="every_6h">every_6h</option>
                  <option value="daily">daily</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f62-fallback-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Fallback Mode
                </label>
                <select
                  id="f62-fallback-mode"
                  value={f62FallbackMode}
                  onChange={(e) =>
                    setF62FallbackMode(e.target.value as F62FallbackMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="redirect_302">redirect_302</option>
                  <option value="redirect_301">redirect_301</option>
                  <option value="interstitial">interstitial</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f62-failure-threshold"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Failure Threshold (1-10)
                </label>
                <input
                  id="f62-failure-threshold"
                  type="number"
                  min={1}
                  max={10}
                  step={1}
                  value={f62FailureThreshold}
                  onChange={(e) => setF62FailureThreshold(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f62-auto-restore"
                    type="checkbox"
                    checked={f62AutoRestoreOnRecovery}
                    onChange={(e) =>
                      setF62AutoRestoreOnRecovery(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Auto-Restore on Recovery
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f63" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f63-policy-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Policy Key
                </label>
                <input
                  id="f63-policy-key"
                  type="text"
                  value={f63PolicyKey}
                  onChange={(e) => setF63PolicyKey(e.target.value)}
                  placeholder="utm-global-taxonomy"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f63-enforcement-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Enforcement Mode
                </label>
                <select
                  id="f63-enforcement-mode"
                  value={f63EnforcementMode}
                  onChange={(e) =>
                    setF63EnforcementMode(e.target.value as F63EnforcementMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="auto_clean">auto_clean</option>
                  <option value="block">block</option>
                  <option value="warn">warn</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f63-case-policy"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Case Policy
                </label>
                <select
                  id="f63-case-policy"
                  value={f63CasePolicy}
                  onChange={(e) =>
                    setF63CasePolicy(e.target.value as F63CasePolicy)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="lowercase">lowercase</option>
                  <option value="snake_case">snake_case</option>
                  <option value="preserve">preserve</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f63-max-value-length"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Max Value Length (8-512)
                </label>
                <input
                  id="f63-max-value-length"
                  type="number"
                  min={8}
                  max={512}
                  step={1}
                  value={f63MaxValueLength}
                  onChange={(e) => setF63MaxValueLength(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f63-required-params"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Required Params (comma-separated)
                </label>
                <input
                  id="f63-required-params"
                  type="text"
                  value={f63RequiredParams}
                  onChange={(e) => setF63RequiredParams(e.target.value)}
                  placeholder="utm_source,utm_medium,utm_campaign"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f63-allowed-sources"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Allowed Sources (comma-separated)
                </label>
                <input
                  id="f63-allowed-sources"
                  type="text"
                  value={f63AllowedSources}
                  onChange={(e) => setF63AllowedSources(e.target.value)}
                  placeholder="partner,email,social,paid_search"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f63-strip-unknown"
                    type="checkbox"
                    checked={f63StripUnknownParams}
                    onChange={(e) => setF63StripUnknownParams(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Strip Unknown Parameters Automatically
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f64" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f64-kit-slug"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Kit Slug
                </label>
                <input
                  id="f64-kit-slug"
                  type="text"
                  value={f64KitSlug}
                  onChange={(e) => setF64KitSlug(e.target.value)}
                  placeholder="q4-launch-swipe-kit"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f64-kit-title"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Kit Title
                </label>
                <input
                  id="f64-kit-title"
                  type="text"
                  value={f64KitTitle}
                  onChange={(e) => setF64KitTitle(e.target.value)}
                  placeholder="Q4 Product Launch Kit"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f64-channel"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Asset Channel
                </label>
                <select
                  id="f64-channel"
                  value={f64Channel}
                  onChange={(e) =>
                    setF64Channel(e.target.value as F64AssetChannel)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="social">social</option>
                  <option value="email">email</option>
                  <option value="blog">blog</option>
                  <option value="paid_ads">paid_ads</option>
                  <option value="video">video</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f64-visibility-scope"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Visibility Scope
                </label>
                <select
                  id="f64-visibility-scope"
                  value={f64VisibilityScope}
                  onChange={(e) =>
                    setF64VisibilityScope(e.target.value as F64VisibilityScope)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="all_partners">all_partners</option>
                  <option value="approved_tier">approved_tier</option>
                  <option value="invite_only">invite_only</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f64-asset-count"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Asset Count (1-500)
                </label>
                <input
                  id="f64-asset-count"
                  type="number"
                  min={1}
                  max={500}
                  step={1}
                  value={f64AssetCount}
                  onChange={(e) => setF64AssetCount(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f64-brand-tokens"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Brand Tokens (comma-separated)
                </label>
                <input
                  id="f64-brand-tokens"
                  type="text"
                  value={f64BrandTokens}
                  onChange={(e) => setF64BrandTokens(e.target.value)}
                  placeholder="logo_light,palette_primary,copy_pack"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f64-auto-embed-links"
                    type="checkbox"
                    checked={f64AutoEmbedTrackingLinks}
                    onChange={(e) =>
                      setF64AutoEmbedTrackingLinks(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Auto-Embed Tracking Links
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f65" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f65-policy-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Policy Key
                </label>
                <input
                  id="f65-policy-key"
                  type="text"
                  value={f65PolicyKey}
                  onChange={(e) => setF65PolicyKey(e.target.value)}
                  placeholder="gate-enterprise-deck"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f65-target-link-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Target Link ID
                </label>
                <input
                  id="f65-target-link-id"
                  type="text"
                  value={f65TargetLinkId}
                  onChange={(e) => setF65TargetLinkId(e.target.value)}
                  placeholder="lnk_01example"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f65-access-scope"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Access Scope
                </label>
                <select
                  id="f65-access-scope"
                  value={f65AccessScope}
                  onChange={(e) =>
                    setF65AccessScope(e.target.value as F65AccessScope)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="password_and_geo">password_and_geo</option>
                  <option value="password_only">password_only</option>
                  <option value="geo_only">geo_only</option>
                  <option value="expiry_only">expiry_only</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f65-geo-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Geo Mode
                </label>
                <select
                  id="f65-geo-mode"
                  value={f65GeoMode}
                  onChange={(e) => setF65GeoMode(e.target.value as F65GeoMode)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="allow_list">allow_list</option>
                  <option value="deny_list">deny_list</option>
                  <option value="disabled">disabled</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f65-country-codes"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Country Codes (ISO-2)
                </label>
                <input
                  id="f65-country-codes"
                  type="text"
                  value={f65CountryCodes}
                  onChange={(e) => setF65CountryCodes(e.target.value)}
                  placeholder="US,CA,GB"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm uppercase focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f65-expiry-hours"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Expiry (hours, 0 = never)
                </label>
                <input
                  id="f65-expiry-hours"
                  type="number"
                  min={0}
                  max={8760}
                  step={1}
                  value={f65ExpiryHours}
                  onChange={(e) => setF65ExpiryHours(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f65-max-clicks"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Max Clicks (0 = unlimited)
                </label>
                <input
                  id="f65-max-clicks"
                  type="number"
                  min={0}
                  max={10000000}
                  step={1}
                  value={f65MaxClicks}
                  onChange={(e) => setF65MaxClicks(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f65-password-required"
                    type="checkbox"
                    checked={f65PasswordRequired}
                    onChange={(e) => setF65PasswordRequired(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Require Password
                </label>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <label
                htmlFor="lg-idempotency-key"
                className="mb-1 block text-xs font-medium text-neutral-600"
              >
                Optional Idempotency-Key
              </label>
              <input
                id="lg-idempotency-key"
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
                  const nextStatus = getLifecycleGovernanceNextToggleStatus(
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
