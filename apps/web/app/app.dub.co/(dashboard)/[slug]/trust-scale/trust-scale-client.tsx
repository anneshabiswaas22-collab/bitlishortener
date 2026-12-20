"use client";

import { useState, useEffect, useCallback } from "react";
import {
  TRUST_SCALE_ENDPOINTS,
  buildF56CreatePayload,
  buildF57CreatePayload,
  buildF58CreatePayload,
  buildF59CreatePayload,
  buildF60CreatePayload,
  buildTrustScalePatchPayload,
  getTrustScaleNextToggleStatus,
  type Batch12FeatureKey,
  type F56ActionMode,
  type F57CommissionUnit,
  type F57ModelType,
  type F58TlsMode,
  type F59QrFormat,
  type F59SourceFormat,
  type F60SyncMode,
  type F60TargetEngine,
} from "./trust-scale-payloads";

export interface TrustScaleClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface TrustScaleFeatureTabConfig {
  key: Batch12FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface TrustScaleRecord {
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

const FEATURE_TABS: ReadonlyArray<TrustScaleFeatureTabConfig> = [
  {
    key: "r29-f56",
    code: "R29-F56",
    label: "Real-Time Phishing & Brand-Abuse Guard",
    shortLabel: "Abuse Guard",
    endpoint: TRUST_SCALE_ENDPOINTS["r29-f56"],
    description:
      "Detect and block phishing, malware, and brand-abuse domains in real time with risk score thresholds and threat-feed enforcement.",
    emptySummary: "real-time phishing, malware, and brand-abuse guard policies",
  },
  {
    key: "r29-f57",
    code: "R29-F57",
    label: "Tiered, Recurring & Lifetime Commission Rules",
    shortLabel: "Commission Rules",
    endpoint: TRUST_SCALE_ENDPOINTS["r29-f57"],
    description:
      "Configure tiered, recurring, or lifetime commission rules with percentage or flat-cent payouts, thresholds, and duration caps.",
    emptySummary: "tiered, recurring, and lifetime commission rules",
  },
  {
    key: "r29-f58",
    code: "R29-F58",
    label: "White-Label Zero-Branding Portal",
    shortLabel: "White-Label Portal",
    endpoint: TRUST_SCALE_ENDPOINTS["r29-f58"],
    description:
      "Provision custom-domain zero-branding portals with managed TLS or HSTS strict mode, brand theming, and support contact routing.",
    emptySummary: "white-label custom-domain zero-branding portals",
  },
  {
    key: "r29-f59",
    code: "R29-F59",
    label: "Bulk CSV/API Link & QR Factory (100k)",
    shortLabel: "Bulk Factory",
    endpoint: TRUST_SCALE_ENDPOINTS["r29-f59"],
    description:
      "Orchestrate bulk CSV, JSONL, or API link and QR code generation jobs up to 100,000 items with configurable chunk sizes.",
    emptySummary: "bulk CSV/API link and QR batch factory jobs",
  },
  {
    key: "r29-f60",
    code: "R29-F60",
    label: "Native R07 PostHog & R37 SQL/BI Sync",
    shortLabel: "BI Attribution Sync",
    endpoint: TRUST_SCALE_ENDPOINTS["r29-f60"],
    description:
      "Sync attribution events natively to R07 PostHog and R37 SQL/BI warehouses with incremental, backfill, or CDC scheduling.",
    emptySummary: "native R07 PostHog and R37 SQL/BI attribution syncs",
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

function normalizeRecord(raw: unknown, index: number): TrustScaleRecord {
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
    ["id", "guardId", "ruleId", "portalId", "batchId", "syncId", "recordId"],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "guardKey",
      "ruleKey",
      "portalSlug",
      "batchKey",
      "syncKey",
      "brandName",
      "customDomain",
      "targetDomainOrPattern",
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
      "actionMode",
      "modelType",
      "tlsMode",
      "sourceFormat",
      "targetEngine",
      "syncMode",
      "customDomain",
      "destinationRef",
      "targetDomainOrPattern",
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
  records: TrustScaleRecord[];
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
    "guards",
    "rules",
    "portals",
    "batches",
    "syncs",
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
        "Authentication required (401). Please sign in to manage trust & scale resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this trust & scale operation.",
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
        "Service temporarily degraded or unavailable (503). Trust & scale is running in fallback mode.",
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

export function TrustScaleClient({
  workspaceSlug,
  workspaceId,
}: TrustScaleClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch12FeatureKey>("r29-f56");
  const [records, setRecords] = useState<TrustScaleRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F56: Real-Time Phishing, Malware & Brand-Abuse Guard
  const [f56GuardKey, setF56GuardKey] = useState<string>("");
  const [f56TargetDomainOrPattern, setF56TargetDomainOrPattern] =
    useState<string>("");
  const [f56ActionMode, setF56ActionMode] = useState<F56ActionMode>("block");
  const [f56RiskThresholdScore, setF56RiskThresholdScore] =
    useState<string>("80");
  const [f56ThreatFeeds, setF56ThreatFeeds] = useState<string>(
    "safebrowsing,urlhaus,phishtank",
  );
  const [f56BlockSubdomains, setF56BlockSubdomains] = useState<boolean>(true);
  const [f56NotifySecurityEmail, setF56NotifySecurityEmail] =
    useState<string>("");

  // F57: Tiered, Recurring & Lifetime Commission Rules
  const [f57RuleKey, setF57RuleKey] = useState<string>("");
  const [f57ProgramId, setF57ProgramId] = useState<string>("");
  const [f57ModelType, setF57ModelType] = useState<F57ModelType>("tiered");
  const [f57CommissionUnit, setF57CommissionUnit] =
    useState<F57CommissionUnit>("percentage");
  const [f57BaseRateValue, setF57BaseRateValue] = useState<string>("15");
  const [f57Currency, setF57Currency] = useState<string>("USD");
  const [f57RecurringMonths, setF57RecurringMonths] = useState<string>("12");
  const [f57TierThresholdCents, setF57TierThresholdCents] =
    useState<string>("100000");

  // F58: White-Label Custom-Domain Zero-Branding Portal
  const [f58PortalSlug, setF58PortalSlug] = useState<string>("");
  const [f58CustomDomain, setF58CustomDomain] = useState<string>("");
  const [f58BrandName, setF58BrandName] = useState<string>("");
  const [f58TlsMode, setF58TlsMode] = useState<F58TlsMode>("auto_managed");
  const [f58PrimaryHex, setF58PrimaryHex] = useState<string>("#111827");
  const [f58HidePlatformBranding, setF58HidePlatformBranding] =
    useState<boolean>(true);
  const [f58SupportEmail, setF58SupportEmail] = useState<string>("");

  // F59: Bulk CSV/API Link & QR Factory (100k Batch)
  const [f59BatchKey, setF59BatchKey] = useState<string>("");
  const [f59SourceFormat, setF59SourceFormat] =
    useState<F59SourceFormat>("csv");
  const [f59TotalItems, setF59TotalItems] = useState<string>("1000");
  const [f59ChunkSize, setF59ChunkSize] = useState<string>("500");
  const [f59GenerateQr, setF59GenerateQr] = useState<boolean>(true);
  const [f59QrFormat, setF59QrFormat] = useState<F59QrFormat>("svg");
  const [f59DestinationPrefix, setF59DestinationPrefix] = useState<string>("");

  // F60: Native R07 PostHog & R37 SQL/BI Attribution Sync
  const [f60SyncKey, setF60SyncKey] = useState<string>("");
  const [f60TargetEngine, setF60TargetEngine] =
    useState<F60TargetEngine>("posthog_r07");
  const [f60DestinationRef, setF60DestinationRef] = useState<string>("");
  const [f60SyncMode, setF60SyncMode] = useState<F60SyncMode>("incremental");
  const [f60CadenceMinutes, setF60CadenceMinutes] = useState<string>("15");
  const [f60LookbackDays, setF60LookbackDays] = useState<string>("30");
  const [f60IncludeRevenueEvents, setF60IncludeRevenueEvents] =
    useState<boolean>(true);

  let activeTab: TrustScaleFeatureTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f56") {
      if (
        f56GuardKey.trim().length === 0 ||
        f56TargetDomainOrPattern.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a guard key and a target domain or pattern before creating.",
        });
        return;
      }
      const built = buildF56CreatePayload({
        workspaceId: resolvedWorkspaceId,
        guardKey: f56GuardKey,
        targetDomainOrPattern: f56TargetDomainOrPattern,
        actionMode: f56ActionMode,
        riskThresholdScore: f56RiskThresholdScore,
        threatFeeds: f56ThreatFeeds,
        blockSubdomains: f56BlockSubdomains,
        notifySecurityEmail: f56NotifySecurityEmail,
      });
      payload = built;
      displayLabel = built.guardKey;
    } else if (activeTab.key === "r29-f57") {
      if (f57RuleKey.trim().length === 0 || f57ProgramId.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a rule key and a program ID before creating.",
        });
        return;
      }
      const built = buildF57CreatePayload({
        workspaceId: resolvedWorkspaceId,
        ruleKey: f57RuleKey,
        programId: f57ProgramId,
        modelType: f57ModelType,
        commissionUnit: f57CommissionUnit,
        baseRateValue: f57BaseRateValue,
        currency: f57Currency,
        recurringMonths: f57RecurringMonths,
        tierThresholdCents: f57TierThresholdCents,
      });
      payload = built;
      displayLabel = built.ruleKey;
    } else if (activeTab.key === "r29-f58") {
      if (
        f58PortalSlug.trim().length === 0 ||
        f58CustomDomain.trim().length === 0 ||
        f58BrandName.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter portal slug, custom domain, and brand name before creating.",
        });
        return;
      }
      const built = buildF58CreatePayload({
        workspaceId: resolvedWorkspaceId,
        portalSlug: f58PortalSlug,
        customDomain: f58CustomDomain,
        brandName: f58BrandName,
        tlsMode: f58TlsMode,
        primaryHex: f58PrimaryHex,
        hidePlatformBranding: f58HidePlatformBranding,
        supportEmail: f58SupportEmail,
      });
      payload = built;
      displayLabel = built.portalSlug;
    } else if (activeTab.key === "r29-f59") {
      if (
        f59BatchKey.trim().length === 0 ||
        f59DestinationPrefix.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a batch key and a destination URL prefix before creating.",
        });
        return;
      }
      const built = buildF59CreatePayload({
        workspaceId: resolvedWorkspaceId,
        batchKey: f59BatchKey,
        sourceFormat: f59SourceFormat,
        totalItems: f59TotalItems,
        chunkSize: f59ChunkSize,
        generateQr: f59GenerateQr,
        qrFormat: f59QrFormat,
        destinationPrefix: f59DestinationPrefix,
      });
      payload = built;
      displayLabel = built.batchKey;
    } else {
      if (
        f60SyncKey.trim().length === 0 ||
        f60DestinationRef.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a sync key and a destination reference before creating.",
        });
        return;
      }
      const built = buildF60CreatePayload({
        workspaceId: resolvedWorkspaceId,
        syncKey: f60SyncKey,
        targetEngine: f60TargetEngine,
        destinationRef: f60DestinationRef,
        syncMode: f60SyncMode,
        cadenceMinutes: f60CadenceMinutes,
        lookbackDays: f60LookbackDays,
        includeRevenueEvents: f60IncludeRevenueEvents,
      });
      payload = built;
      displayLabel = built.syncKey;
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
      if (activeTab.key === "r29-f56") {
        setF56GuardKey("");
        setF56TargetDomainOrPattern("");
        setF56NotifySecurityEmail("");
      } else if (activeTab.key === "r29-f57") {
        setF57RuleKey("");
        setF57ProgramId("");
      } else if (activeTab.key === "r29-f58") {
        setF58PortalSlug("");
        setF58CustomDomain("");
        setF58BrandName("");
        setF58SupportEmail("");
      } else if (activeTab.key === "r29-f59") {
        setF59BatchKey("");
        setF59DestinationPrefix("");
      } else {
        setF60SyncKey("");
        setF60DestinationRef("");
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
    f56ActionMode,
    f56BlockSubdomains,
    f56GuardKey,
    f56NotifySecurityEmail,
    f56RiskThresholdScore,
    f56TargetDomainOrPattern,
    f56ThreatFeeds,
    f57BaseRateValue,
    f57CommissionUnit,
    f57Currency,
    f57ModelType,
    f57ProgramId,
    f57RecurringMonths,
    f57RuleKey,
    f57TierThresholdCents,
    f58BrandName,
    f58CustomDomain,
    f58HidePlatformBranding,
    f58PortalSlug,
    f58PrimaryHex,
    f58SupportEmail,
    f58TlsMode,
    f59BatchKey,
    f59ChunkSize,
    f59DestinationPrefix,
    f59GenerateQr,
    f59QrFormat,
    f59SourceFormat,
    f59TotalItems,
    f60CadenceMinutes,
    f60DestinationRef,
    f60IncludeRevenueEvents,
    f60LookbackDays,
    f60SyncKey,
    f60SyncMode,
    f60TargetEngine,
    fetchRecords,
    resolvedWorkspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: TrustScaleRecord) => {
      const nextStatus = getTrustScaleNextToggleStatus(record.status);
      const patchPayload = buildTrustScalePatchPayload(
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
    async (record: TrustScaleRecord) => {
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
        aria-label="Trust & Scale Modules"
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
          {activeTab.key === "r29-f56" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f56-guard-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Guard Key
                </label>
                <input
                  id="f56-guard-key"
                  type="text"
                  value={f56GuardKey}
                  onChange={(e) => setF56GuardKey(e.target.value)}
                  placeholder="guard-phishing-prod-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f56-target-domain"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Target Domain / Pattern
                </label>
                <input
                  id="f56-target-domain"
                  type="text"
                  value={f56TargetDomainOrPattern}
                  onChange={(e) => setF56TargetDomainOrPattern(e.target.value)}
                  placeholder="*.lookalike-brand.example"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f56-action-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Action Mode
                </label>
                <select
                  id="f56-action-mode"
                  value={f56ActionMode}
                  onChange={(e) =>
                    setF56ActionMode(e.target.value as F56ActionMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="block">block</option>
                  <option value="quarantine">quarantine</option>
                  <option value="warn">warn</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f56-risk-threshold"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Risk Threshold (1-100)
                </label>
                <input
                  id="f56-risk-threshold"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={f56RiskThresholdScore}
                  onChange={(e) => setF56RiskThresholdScore(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f56-threat-feeds"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Threat Feeds (comma-separated)
                </label>
                <input
                  id="f56-threat-feeds"
                  type="text"
                  value={f56ThreatFeeds}
                  onChange={(e) => setF56ThreatFeeds(e.target.value)}
                  placeholder="safebrowsing,urlhaus,phishtank"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f56-notify-email"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Security Alert Email
                </label>
                <input
                  id="f56-notify-email"
                  type="email"
                  value={f56NotifySecurityEmail}
                  onChange={(e) => setF56NotifySecurityEmail(e.target.value)}
                  placeholder="security@example.com"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f56-block-subdomains"
                    type="checkbox"
                    checked={f56BlockSubdomains}
                    onChange={(e) => setF56BlockSubdomains(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Block Subdomains
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f57" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f57-rule-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Rule Key
                </label>
                <input
                  id="f57-rule-key"
                  type="text"
                  value={f57RuleKey}
                  onChange={(e) => setF57RuleKey(e.target.value)}
                  placeholder="comm-partner-gold-tier"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f57-program-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Program ID
                </label>
                <input
                  id="f57-program-id"
                  type="text"
                  value={f57ProgramId}
                  onChange={(e) => setF57ProgramId(e.target.value)}
                  placeholder="prg_01example"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f57-model-type"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Model Type
                </label>
                <select
                  id="f57-model-type"
                  value={f57ModelType}
                  onChange={(e) =>
                    setF57ModelType(e.target.value as F57ModelType)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="tiered">tiered</option>
                  <option value="recurring">recurring</option>
                  <option value="lifetime">lifetime</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f57-commission-unit"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Commission Unit
                </label>
                <select
                  id="f57-commission-unit"
                  value={f57CommissionUnit}
                  onChange={(e) =>
                    setF57CommissionUnit(e.target.value as F57CommissionUnit)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="percentage">percentage</option>
                  <option value="flat_cents">flat_cents</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f57-base-rate"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Base Rate Value
                </label>
                <input
                  id="f57-base-rate"
                  type="number"
                  min={1}
                  step={1}
                  value={f57BaseRateValue}
                  onChange={(e) => setF57BaseRateValue(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f57-currency"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Currency (ISO 4217)
                </label>
                <input
                  id="f57-currency"
                  type="text"
                  maxLength={3}
                  value={f57Currency}
                  onChange={(e) => setF57Currency(e.target.value)}
                  placeholder="USD"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm uppercase focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f57-recurring-months"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Recurring Months (0 = lifetime)
                </label>
                <input
                  id="f57-recurring-months"
                  type="number"
                  min={0}
                  max={120}
                  step={1}
                  value={f57RecurringMonths}
                  onChange={(e) => setF57RecurringMonths(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f57-tier-threshold"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Tier Threshold (cents)
                </label>
                <input
                  id="f57-tier-threshold"
                  type="number"
                  min={0}
                  max={1000000000}
                  step={1}
                  value={f57TierThresholdCents}
                  onChange={(e) => setF57TierThresholdCents(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f58" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f58-portal-slug"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Portal Slug
                </label>
                <input
                  id="f58-portal-slug"
                  type="text"
                  value={f58PortalSlug}
                  onChange={(e) => setF58PortalSlug(e.target.value)}
                  placeholder="partners-acme"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f58-custom-domain"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Custom Domain
                </label>
                <input
                  id="f58-custom-domain"
                  type="text"
                  value={f58CustomDomain}
                  onChange={(e) => setF58CustomDomain(e.target.value)}
                  placeholder="partners.acme.example"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f58-brand-name"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Brand Name
                </label>
                <input
                  id="f58-brand-name"
                  type="text"
                  value={f58BrandName}
                  onChange={(e) => setF58BrandName(e.target.value)}
                  placeholder="Acme Partner Hub"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f58-tls-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  TLS Mode
                </label>
                <select
                  id="f58-tls-mode"
                  value={f58TlsMode}
                  onChange={(e) => setF58TlsMode(e.target.value as F58TlsMode)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="auto_managed">auto_managed</option>
                  <option value="custom_cert">custom_cert</option>
                  <option value="hsts_strict">hsts_strict</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f58-primary-hex"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Primary Hex
                </label>
                <input
                  id="f58-primary-hex"
                  type="text"
                  value={f58PrimaryHex}
                  onChange={(e) => setF58PrimaryHex(e.target.value)}
                  placeholder="#111827"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f58-support-email"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Support Email
                </label>
                <input
                  id="f58-support-email"
                  type="email"
                  value={f58SupportEmail}
                  onChange={(e) => setF58SupportEmail(e.target.value)}
                  placeholder="support@acme.example"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f58-hide-branding"
                    type="checkbox"
                    checked={f58HidePlatformBranding}
                    onChange={(e) =>
                      setF58HidePlatformBranding(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Zero Platform Branding
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f59" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f59-batch-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Batch Key
                </label>
                <input
                  id="f59-batch-key"
                  type="text"
                  value={f59BatchKey}
                  onChange={(e) => setF59BatchKey(e.target.value)}
                  placeholder="bulk-q4-qr-run-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f59-source-format"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Source Format
                </label>
                <select
                  id="f59-source-format"
                  value={f59SourceFormat}
                  onChange={(e) =>
                    setF59SourceFormat(e.target.value as F59SourceFormat)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="csv">csv</option>
                  <option value="jsonl">jsonl</option>
                  <option value="api_batch">api_batch</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f59-total-items"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Total Items (1-100000)
                </label>
                <input
                  id="f59-total-items"
                  type="number"
                  min={1}
                  max={100000}
                  step={1}
                  value={f59TotalItems}
                  onChange={(e) => setF59TotalItems(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f59-chunk-size"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Chunk Size (50-5000)
                </label>
                <input
                  id="f59-chunk-size"
                  type="number"
                  min={50}
                  max={5000}
                  step={1}
                  value={f59ChunkSize}
                  onChange={(e) => setF59ChunkSize(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f59-destination-prefix"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Destination URL Prefix
                </label>
                <input
                  id="f59-destination-prefix"
                  type="url"
                  value={f59DestinationPrefix}
                  onChange={(e) => setF59DestinationPrefix(e.target.value)}
                  placeholder="https://example.com/campaign/"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f59-qr-format"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  QR Output Format
                </label>
                <select
                  id="f59-qr-format"
                  value={f59QrFormat}
                  onChange={(e) =>
                    setF59QrFormat(e.target.value as F59QrFormat)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="svg">svg</option>
                  <option value="png">png</option>
                  <option value="none">none</option>
                </select>
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f59-generate-qr"
                    type="checkbox"
                    checked={f59GenerateQr}
                    onChange={(e) => setF59GenerateQr(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Generate QR Codes
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f60" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f60-sync-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Sync Key
                </label>
                <input
                  id="f60-sync-key"
                  type="text"
                  value={f60SyncKey}
                  onChange={(e) => setF60SyncKey(e.target.value)}
                  placeholder="sync-posthog-r07-prod"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f60-target-engine"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Target Engine
                </label>
                <select
                  id="f60-target-engine"
                  value={f60TargetEngine}
                  onChange={(e) =>
                    setF60TargetEngine(e.target.value as F60TargetEngine)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="posthog_r07">posthog_r07</option>
                  <option value="sql_bi_r37">sql_bi_r37</option>
                  <option value="dual_sync">dual_sync</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f60-destination-ref"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Destination Ref
                </label>
                <input
                  id="f60-destination-ref"
                  type="text"
                  value={f60DestinationRef}
                  onChange={(e) => setF60DestinationRef(e.target.value)}
                  placeholder="posthog://proj_01/events or bi://warehouse/attribution"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f60-sync-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Sync Mode
                </label>
                <select
                  id="f60-sync-mode"
                  value={f60SyncMode}
                  onChange={(e) =>
                    setF60SyncMode(e.target.value as F60SyncMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="incremental">incremental</option>
                  <option value="backfill">backfill</option>
                  <option value="cdc">cdc</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f60-cadence-minutes"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Cadence (minutes)
                </label>
                <input
                  id="f60-cadence-minutes"
                  type="number"
                  min={1}
                  max={1440}
                  step={1}
                  value={f60CadenceMinutes}
                  onChange={(e) => setF60CadenceMinutes(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f60-lookback-days"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Lookback Window (days)
                </label>
                <input
                  id="f60-lookback-days"
                  type="number"
                  min={1}
                  max={365}
                  step={1}
                  value={f60LookbackDays}
                  onChange={(e) => setF60LookbackDays(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f60-include-revenue"
                    type="checkbox"
                    checked={f60IncludeRevenueEvents}
                    onChange={(e) =>
                      setF60IncludeRevenueEvents(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Include Revenue Events
                </label>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <label
                htmlFor="ts-idempotency-key"
                className="mb-1 block text-xs font-medium text-neutral-600"
              >
                Optional Idempotency-Key
              </label>
              <input
                id="ts-idempotency-key"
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
                  const nextStatus = getTrustScaleNextToggleStatus(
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
