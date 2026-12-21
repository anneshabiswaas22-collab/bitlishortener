"use client";

import { useState, useEffect, useCallback } from "react";
import {
  ATTRIBUTION_ROUTING_ENDPOINTS,
  buildAttributionRoutingPatchPayload,
  buildF46CreatePayload,
  buildF47CreatePayload,
  buildF48CreatePayload,
  buildF49CreatePayload,
  buildF50CreatePayload,
  getAttributionRoutingNextToggleStatus,
  type Batch10FeatureKey,
  type F46ChallengeAction,
  type F46SensitivityMode,
  type F47AttributionModel,
  type F48CrmProvider,
  type F48DealStage,
  type F49ErrorCorrection,
  type F49VectorFormat,
  type F50DeviceOs,
} from "./attribution-routing-payloads";

export interface AttributionRoutingClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface AttributionRoutingFeatureTabConfig {
  key: Batch10FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface AttributionRoutingRecord {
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

const FEATURE_TABS: ReadonlyArray<AttributionRoutingFeatureTabConfig> = [
  {
    key: "r29-f46",
    code: "R29-F46",
    label: "Click Fraud & Self-Referral Shield",
    shortLabel: "Fraud Shield",
    endpoint: ATTRIBUTION_ROUTING_ENDPOINTS["r29-f46"],
    description:
      "Configure real-time click fraud detection, self-referral blocking, velocity limits, bot score thresholds, and enforcement actions.",
    emptySummary: "real-time click fraud and self-referral shield policies",
  },
  {
    key: "r29-f47",
    code: "R29-F47",
    label: "Multi-Touch Attribution Models",
    shortLabel: "Multi-Touch",
    endpoint: ATTRIBUTION_ROUTING_ENDPOINTS["r29-f47"],
    description:
      "Manage linear, time-decay, and Shapley attribution models with lookback windows, half-life decay, and view-through controls.",
    emptySummary: "multi-touch attribution model configurations",
  },
  {
    key: "r29-f48",
    code: "R29-F48",
    label: "B2B Deal Registration & CRM Sync",
    shortLabel: "Deal CRM Sync",
    endpoint: ATTRIBUTION_ROUTING_ENDPOINTS["r29-f48"],
    description:
      "Register B2B partner deals synced to HubSpot, Salesforce, or Pipedrive via R26 with stage tracking and cent-denominated value.",
    emptySummary: "B2B partner deal registration and CRM sync records",
  },
  {
    key: "r29-f49",
    code: "R29-F49",
    label: "Dynamic Vector QR Print Studio",
    shortLabel: "QR Print Studio",
    endpoint: ATTRIBUTION_ROUTING_ENDPOINTS["r29-f49"],
    description:
      "Create unlimited dynamic vector QR codes in SVG, PDF, or EPS with error correction levels, brand hex colors, and print DPI.",
    emptySummary: "dynamic vector QR print studio assets",
  },
  {
    key: "r29-f50",
    code: "R29-F50",
    label: "Smart Geo / Device / Time Routing",
    shortLabel: "Smart Routing",
    endpoint: ATTRIBUTION_ROUTING_ENDPOINTS["r29-f50"],
    description:
      "Route clicks dynamically by ISO country codes, device OS, UTC time windows, priority order, and fallback destination URLs.",
    emptySummary: "smart geo, device OS, and time-window routing rules",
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
): AttributionRoutingRecord {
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
    ["id", "policyId", "modelId", "dealId", "qrId", "ruleId", "recordId"],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "policyKey",
      "modelKey",
      "dealKey",
      "qrKey",
      "ruleKey",
      "crmObjectId",
      "destinationUrl",
      "targetUrl",
      "name",
      "title",
    ],
    id,
  );
  const status = readString(
    raw,
    ["status", "dealStage", "state"],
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
      "sensitivityMode",
      "challengeAction",
      "attributionModel",
      "crmProvider",
      "vectorFormat",
      "destinationUrl",
      "deviceOs",
      "targetUrl",
      "fallbackUrl",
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
  records: AttributionRoutingRecord[];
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
    "models",
    "deals",
    "qrCodes",
    "rules",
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
        "Authentication required (401). Please sign in to manage attribution & routing resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this attribution & routing operation.",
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
        "Service temporarily degraded or unavailable (503). Attribution & routing is running in fallback mode.",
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

export function AttributionRoutingClient({
  workspaceSlug,
  workspaceId,
}: AttributionRoutingClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch10FeatureKey>("r29-f46");
  const [records, setRecords] = useState<AttributionRoutingRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F46: Real-Time Click Fraud & Self-Referral Shield
  const [f46PolicyKey, setF46PolicyKey] = useState<string>("");
  const [f46SensitivityMode, setF46SensitivityMode] =
    useState<F46SensitivityMode>("balanced");
  const [f46BlockSelfReferrals, setF46BlockSelfReferrals] =
    useState<boolean>(true);
  const [f46MaxClickVelocityPerMinute, setF46MaxClickVelocityPerMinute] =
    useState<string>("120");
  const [f46BotScoreThreshold, setF46BotScoreThreshold] =
    useState<string>("75");
  const [f46ChallengeAction, setF46ChallengeAction] =
    useState<F46ChallengeAction>("challenge");

  // F47: Multi-Touch Attribution (Linear / Time-Decay / Shapley)
  const [f47ModelKey, setF47ModelKey] = useState<string>("");
  const [f47AttributionModel, setF47AttributionModel] =
    useState<F47AttributionModel>("linear");
  const [f47LookbackWindowDays, setF47LookbackWindowDays] =
    useState<string>("30");
  const [f47HalfLifeDays, setF47HalfLifeDays] = useState<string>("7");
  const [f47MinTouchpoints, setF47MinTouchpoints] = useState<string>("1");
  const [f47IncludeViewThrough, setF47IncludeViewThrough] =
    useState<boolean>(false);

  // F48: B2B Partner Deal Registration & R26 CRM Sync
  const [f48DealKey, setF48DealKey] = useState<string>("");
  const [f48PartnerId, setF48PartnerId] = useState<string>("");
  const [f48CrmProvider, setF48CrmProvider] =
    useState<F48CrmProvider>("hubspot");
  const [f48CrmObjectId, setF48CrmObjectId] = useState<string>("");
  const [f48DealStage, setF48DealStage] = useState<F48DealStage>("registered");
  const [f48Currency, setF48Currency] = useState<string>("USD");
  const [f48AmountCents, setF48AmountCents] = useState<string>("250000");

  // F49: Unlimited Dynamic Vector QR Print Studio
  const [f49QrKey, setF49QrKey] = useState<string>("");
  const [f49DestinationUrl, setF49DestinationUrl] = useState<string>("");
  const [f49VectorFormat, setF49VectorFormat] =
    useState<F49VectorFormat>("svg");
  const [f49ErrorCorrection, setF49ErrorCorrection] =
    useState<F49ErrorCorrection>("M");
  const [f49ForegroundHex, setF49ForegroundHex] = useState<string>("#111827");
  const [f49BackgroundHex, setF49BackgroundHex] = useState<string>("#FFFFFF");
  const [f49PrintDpi, setF49PrintDpi] = useState<string>("300");

  // F50: Smart Geo / Device OS / Time-Window Routing
  const [f50RuleKey, setF50RuleKey] = useState<string>("");
  const [f50TargetUrl, setF50TargetUrl] = useState<string>("");
  const [f50GeoCountries, setF50GeoCountries] = useState<string>("US,CA");
  const [f50DeviceOs, setF50DeviceOs] = useState<F50DeviceOs>("any");
  const [f50WindowStartUtc, setF50WindowStartUtc] = useState<string>("");
  const [f50WindowEndUtc, setF50WindowEndUtc] = useState<string>("");
  const [f50FallbackUrl, setF50FallbackUrl] = useState<string>("");
  const [f50Priority, setF50Priority] = useState<string>("100");

  let activeTab: AttributionRoutingFeatureTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f46") {
      if (f46PolicyKey.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a policy key before creating.",
        });
        return;
      }
      const built = buildF46CreatePayload({
        workspaceId: resolvedWorkspaceId,
        policyKey: f46PolicyKey,
        sensitivityMode: f46SensitivityMode,
        blockSelfReferrals: f46BlockSelfReferrals,
        maxClickVelocityPerMinute: f46MaxClickVelocityPerMinute,
        botScoreThreshold: f46BotScoreThreshold,
        challengeAction: f46ChallengeAction,
      });
      payload = built;
      displayLabel = built.policyKey;
    } else if (activeTab.key === "r29-f47") {
      if (f47ModelKey.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a model key before creating.",
        });
        return;
      }
      const built = buildF47CreatePayload({
        workspaceId: resolvedWorkspaceId,
        modelKey: f47ModelKey,
        attributionModel: f47AttributionModel,
        lookbackWindowDays: f47LookbackWindowDays,
        halfLifeDays: f47HalfLifeDays,
        minTouchpoints: f47MinTouchpoints,
        includeViewThrough: f47IncludeViewThrough,
      });
      payload = built;
      displayLabel = built.modelKey;
    } else if (activeTab.key === "r29-f48") {
      if (
        f48DealKey.trim().length === 0 ||
        f48PartnerId.trim().length === 0 ||
        f48CrmObjectId.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter deal key, partner ID, and CRM object ID before creating.",
        });
        return;
      }
      const built = buildF48CreatePayload({
        workspaceId: resolvedWorkspaceId,
        dealKey: f48DealKey,
        partnerId: f48PartnerId,
        crmProvider: f48CrmProvider,
        crmObjectId: f48CrmObjectId,
        dealStage: f48DealStage,
        currency: f48Currency,
        amountCents: f48AmountCents,
      });
      payload = built;
      displayLabel = built.dealKey;
    } else if (activeTab.key === "r29-f49") {
      if (
        f49QrKey.trim().length === 0 ||
        f49DestinationUrl.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a QR key and a destination URL before creating.",
        });
        return;
      }
      const built = buildF49CreatePayload({
        workspaceId: resolvedWorkspaceId,
        qrKey: f49QrKey,
        destinationUrl: f49DestinationUrl,
        vectorFormat: f49VectorFormat,
        errorCorrection: f49ErrorCorrection,
        foregroundHex: f49ForegroundHex,
        backgroundHex: f49BackgroundHex,
        printDpi: f49PrintDpi,
      });
      payload = built;
      displayLabel = built.qrKey;
    } else {
      if (
        f50RuleKey.trim().length === 0 ||
        f50TargetUrl.trim().length === 0 ||
        f50FallbackUrl.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter rule key, target URL, and fallback URL before creating.",
        });
        return;
      }
      const built = buildF50CreatePayload({
        workspaceId: resolvedWorkspaceId,
        ruleKey: f50RuleKey,
        targetUrl: f50TargetUrl,
        geoCountries: f50GeoCountries,
        deviceOs: f50DeviceOs,
        windowStartUtc: f50WindowStartUtc,
        windowEndUtc: f50WindowEndUtc,
        fallbackUrl: f50FallbackUrl,
        priority: f50Priority,
      });
      payload = built;
      displayLabel = built.ruleKey;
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
      if (activeTab.key === "r29-f46") {
        setF46PolicyKey("");
      } else if (activeTab.key === "r29-f47") {
        setF47ModelKey("");
      } else if (activeTab.key === "r29-f48") {
        setF48DealKey("");
        setF48PartnerId("");
        setF48CrmObjectId("");
      } else if (activeTab.key === "r29-f49") {
        setF49QrKey("");
        setF49DestinationUrl("");
      } else {
        setF50RuleKey("");
        setF50TargetUrl("");
        setF50WindowStartUtc("");
        setF50WindowEndUtc("");
        setF50FallbackUrl("");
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
    f46BlockSelfReferrals,
    f46BotScoreThreshold,
    f46ChallengeAction,
    f46MaxClickVelocityPerMinute,
    f46PolicyKey,
    f46SensitivityMode,
    f47AttributionModel,
    f47HalfLifeDays,
    f47IncludeViewThrough,
    f47LookbackWindowDays,
    f47MinTouchpoints,
    f47ModelKey,
    f48AmountCents,
    f48CrmObjectId,
    f48CrmProvider,
    f48Currency,
    f48DealKey,
    f48DealStage,
    f48PartnerId,
    f49BackgroundHex,
    f49DestinationUrl,
    f49ErrorCorrection,
    f49ForegroundHex,
    f49PrintDpi,
    f49QrKey,
    f49VectorFormat,
    f50DeviceOs,
    f50FallbackUrl,
    f50GeoCountries,
    f50Priority,
    f50RuleKey,
    f50TargetUrl,
    f50WindowEndUtc,
    f50WindowStartUtc,
    fetchRecords,
    resolvedWorkspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: AttributionRoutingRecord) => {
      const nextStatus = getAttributionRoutingNextToggleStatus(record.status);
      const patchPayload = buildAttributionRoutingPatchPayload(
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
    async (record: AttributionRoutingRecord) => {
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
        aria-label="Attribution & Routing Modules"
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
          {activeTab.key === "r29-f46" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f46-policy-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Policy Key
                </label>
                <input
                  id="f46-policy-key"
                  type="text"
                  value={f46PolicyKey}
                  onChange={(e) => setF46PolicyKey(e.target.value)}
                  placeholder="fraud-shield-prod-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f46-sensitivity-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Sensitivity Mode
                </label>
                <select
                  id="f46-sensitivity-mode"
                  value={f46SensitivityMode}
                  onChange={(e) =>
                    setF46SensitivityMode(e.target.value as F46SensitivityMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="strict">strict</option>
                  <option value="balanced">balanced</option>
                  <option value="monitor">monitor</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f46-challenge-action"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Challenge Action
                </label>
                <select
                  id="f46-challenge-action"
                  value={f46ChallengeAction}
                  onChange={(e) =>
                    setF46ChallengeAction(e.target.value as F46ChallengeAction)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="block">block</option>
                  <option value="challenge">challenge</option>
                  <option value="flag">flag</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f46-max-velocity"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Max Click Velocity / Min
                </label>
                <input
                  id="f46-max-velocity"
                  type="number"
                  min={1}
                  max={100000}
                  step={1}
                  value={f46MaxClickVelocityPerMinute}
                  onChange={(e) =>
                    setF46MaxClickVelocityPerMinute(e.target.value)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f46-bot-threshold"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Bot Score Threshold (1-100)
                </label>
                <input
                  id="f46-bot-threshold"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={f46BotScoreThreshold}
                  onChange={(e) => setF46BotScoreThreshold(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f46-block-self-referrals"
                    type="checkbox"
                    checked={f46BlockSelfReferrals}
                    onChange={(e) => setF46BlockSelfReferrals(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Block Self-Referrals
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f47" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f47-model-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Model Key
                </label>
                <input
                  id="f47-model-key"
                  type="text"
                  value={f47ModelKey}
                  onChange={(e) => setF47ModelKey(e.target.value)}
                  placeholder="attr-shapley-30d"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f47-attribution-model"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Attribution Model
                </label>
                <select
                  id="f47-attribution-model"
                  value={f47AttributionModel}
                  onChange={(e) =>
                    setF47AttributionModel(
                      e.target.value as F47AttributionModel,
                    )
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="linear">linear</option>
                  <option value="time_decay">time_decay</option>
                  <option value="shapley">shapley</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f47-lookback-days"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Lookback Window (days)
                </label>
                <input
                  id="f47-lookback-days"
                  type="number"
                  min={1}
                  max={365}
                  step={1}
                  value={f47LookbackWindowDays}
                  onChange={(e) => setF47LookbackWindowDays(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f47-half-life-days"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Half-Life (days)
                </label>
                <input
                  id="f47-half-life-days"
                  type="number"
                  min={1}
                  max={180}
                  step={1}
                  value={f47HalfLifeDays}
                  onChange={(e) => setF47HalfLifeDays(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f47-min-touchpoints"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Min Touchpoints
                </label>
                <input
                  id="f47-min-touchpoints"
                  type="number"
                  min={1}
                  max={50}
                  step={1}
                  value={f47MinTouchpoints}
                  onChange={(e) => setF47MinTouchpoints(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f47-include-view-through"
                    type="checkbox"
                    checked={f47IncludeViewThrough}
                    onChange={(e) => setF47IncludeViewThrough(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Include View-Through
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f48" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f48-deal-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Deal Key
                </label>
                <input
                  id="f48-deal-key"
                  type="text"
                  value={f48DealKey}
                  onChange={(e) => setF48DealKey(e.target.value)}
                  placeholder="deal-acme-q4-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f48-partner-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Partner ID
                </label>
                <input
                  id="f48-partner-id"
                  type="text"
                  value={f48PartnerId}
                  onChange={(e) => setF48PartnerId(e.target.value)}
                  placeholder="prt_01example"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f48-crm-provider"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  CRM Provider
                </label>
                <select
                  id="f48-crm-provider"
                  value={f48CrmProvider}
                  onChange={(e) =>
                    setF48CrmProvider(e.target.value as F48CrmProvider)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="hubspot">hubspot</option>
                  <option value="salesforce">salesforce</option>
                  <option value="pipedrive">pipedrive</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f48-crm-object-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  CRM Object ID
                </label>
                <input
                  id="f48-crm-object-id"
                  type="text"
                  value={f48CrmObjectId}
                  onChange={(e) => setF48CrmObjectId(e.target.value)}
                  placeholder="opp_0065e000009"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f48-deal-stage"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Deal Stage
                </label>
                <select
                  id="f48-deal-stage"
                  value={f48DealStage}
                  onChange={(e) =>
                    setF48DealStage(e.target.value as F48DealStage)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="registered">registered</option>
                  <option value="qualified">qualified</option>
                  <option value="negotiation">negotiation</option>
                  <option value="closed_won">closed_won</option>
                  <option value="closed_lost">closed_lost</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f48-currency"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Currency (ISO 4217)
                </label>
                <input
                  id="f48-currency"
                  type="text"
                  maxLength={3}
                  value={f48Currency}
                  onChange={(e) => setF48Currency(e.target.value)}
                  placeholder="USD"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm uppercase focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f48-amount-cents"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Amount (cents)
                </label>
                <input
                  id="f48-amount-cents"
                  type="number"
                  min={1}
                  step={1}
                  value={f48AmountCents}
                  onChange={(e) => setF48AmountCents(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f49" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f49-qr-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  QR Key
                </label>
                <input
                  id="f49-qr-key"
                  type="text"
                  value={f49QrKey}
                  onChange={(e) => setF49QrKey(e.target.value)}
                  placeholder="qr-print-brochure-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f49-destination-url"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Destination URL
                </label>
                <input
                  id="f49-destination-url"
                  type="url"
                  value={f49DestinationUrl}
                  onChange={(e) => setF49DestinationUrl(e.target.value)}
                  placeholder="https://example.com/campaign"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f49-vector-format"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Vector Format
                </label>
                <select
                  id="f49-vector-format"
                  value={f49VectorFormat}
                  onChange={(e) =>
                    setF49VectorFormat(e.target.value as F49VectorFormat)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="svg">svg</option>
                  <option value="pdf">pdf</option>
                  <option value="eps">eps</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f49-error-correction"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Error Correction
                </label>
                <select
                  id="f49-error-correction"
                  value={f49ErrorCorrection}
                  onChange={(e) =>
                    setF49ErrorCorrection(e.target.value as F49ErrorCorrection)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="L">L (7%)</option>
                  <option value="M">M (15%)</option>
                  <option value="Q">Q (25%)</option>
                  <option value="H">H (30%)</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f49-fg-hex"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Foreground Hex
                </label>
                <input
                  id="f49-fg-hex"
                  type="text"
                  value={f49ForegroundHex}
                  onChange={(e) => setF49ForegroundHex(e.target.value)}
                  placeholder="#111827"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f49-bg-hex"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Background Hex
                </label>
                <input
                  id="f49-bg-hex"
                  type="text"
                  value={f49BackgroundHex}
                  onChange={(e) => setF49BackgroundHex(e.target.value)}
                  placeholder="#FFFFFF"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f49-print-dpi"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Print DPI
                </label>
                <input
                  id="f49-print-dpi"
                  type="number"
                  min={72}
                  max={2400}
                  step={1}
                  value={f49PrintDpi}
                  onChange={(e) => setF49PrintDpi(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f50" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f50-rule-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Rule Key
                </label>
                <input
                  id="f50-rule-key"
                  type="text"
                  value={f50RuleKey}
                  onChange={(e) => setF50RuleKey(e.target.value)}
                  placeholder="route-na-ios-peak"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f50-target-url"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Target URL
                </label>
                <input
                  id="f50-target-url"
                  type="url"
                  value={f50TargetUrl}
                  onChange={(e) => setF50TargetUrl(e.target.value)}
                  placeholder="https://example.com/na-promo"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f50-device-os"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Device OS
                </label>
                <select
                  id="f50-device-os"
                  value={f50DeviceOs}
                  onChange={(e) =>
                    setF50DeviceOs(e.target.value as F50DeviceOs)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="any">any</option>
                  <option value="ios">ios</option>
                  <option value="android">android</option>
                  <option value="macos">macos</option>
                  <option value="windows">windows</option>
                  <option value="linux">linux</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f50-geo-countries"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Geo Countries (ISO-2)
                </label>
                <input
                  id="f50-geo-countries"
                  type="text"
                  value={f50GeoCountries}
                  onChange={(e) => setF50GeoCountries(e.target.value)}
                  placeholder="US,CA,GB"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm uppercase focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f50-window-start"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Window Start (UTC ISO)
                </label>
                <input
                  id="f50-window-start"
                  type="text"
                  value={f50WindowStartUtc}
                  onChange={(e) => setF50WindowStartUtc(e.target.value)}
                  placeholder="2026-12-20T00:00:00Z"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f50-window-end"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Window End (UTC ISO)
                </label>
                <input
                  id="f50-window-end"
                  type="text"
                  value={f50WindowEndUtc}
                  onChange={(e) => setF50WindowEndUtc(e.target.value)}
                  placeholder="2026-12-31T23:59:59Z"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f50-priority"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Priority
                </label>
                <input
                  id="f50-priority"
                  type="number"
                  min={1}
                  max={10000}
                  step={1}
                  value={f50Priority}
                  onChange={(e) => setF50Priority(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-4">
                <label
                  htmlFor="f50-fallback-url"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Fallback URL
                </label>
                <input
                  id="f50-fallback-url"
                  type="url"
                  value={f50FallbackUrl}
                  onChange={(e) => setF50FallbackUrl(e.target.value)}
                  placeholder="https://example.com/default"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <label
                htmlFor="ar-idempotency-key"
                className="mb-1 block text-xs font-medium text-neutral-600"
              >
                Optional Idempotency-Key
              </label>
              <input
                id="ar-idempotency-key"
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
                  const nextStatus = getAttributionRoutingNextToggleStatus(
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
                            record.status === "closed_lost" ||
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
