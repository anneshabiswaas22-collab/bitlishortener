"use client";

import { useState, useEffect, useCallback } from "react";
import {
  CONVERSION_COMMERCE_ENDPOINTS,
  buildConversionCommercePatchPayload,
  buildF51CreatePayload,
  buildF52CreatePayload,
  buildF53CreatePayload,
  buildF54CreatePayload,
  buildF55CreatePayload,
  getConversionCommerceNextToggleStatus,
  type Batch11FeatureKey,
  type F51AllocationMode,
  type F52Processor,
  type F53CommissionType,
  type F54AdPlatform,
  type F54EventName,
  type F55ThemePreset,
} from "./conversion-commerce-payloads";

export interface ConversionCommerceClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface ConversionCommerceFeatureTabConfig {
  key: Batch11FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface ConversionCommerceRecord {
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

const FEATURE_TABS: ReadonlyArray<ConversionCommerceFeatureTabConfig> = [
  {
    key: "r29-f51",
    code: "R29-F51",
    label: "Edge A/B Split Testing Links (R16)",
    shortLabel: "Edge A/B Links",
    endpoint: CONVERSION_COMMERCE_ENDPOINTS["r29-f51"],
    description:
      "Run low-latency edge A/B split tests on short links integrated with R16 using weighted, bandit, or sticky-cookie allocation.",
    emptySummary: "edge A/B split testing link experiments",
  },
  {
    key: "r29-f52",
    code: "R29-F52",
    label: "Multi-Processor Revenue Webhooks",
    shortLabel: "Revenue Webhooks",
    endpoint: CONVERSION_COMMERCE_ENDPOINTS["r29-f52"],
    description:
      "Ingest signed revenue webhooks from Stripe, Paddle, and Razorpay with idempotency windows, event filters, and retry limits.",
    emptySummary: "multi-processor revenue webhook configurations",
  },
  {
    key: "r29-f53",
    code: "R29-F53",
    label: "Creator & Influencer Promo Code Attribution",
    shortLabel: "Promo Attribution",
    endpoint: CONVERSION_COMMERCE_ENDPOINTS["r29-f53"],
    description:
      "Attribute conversions to creator and influencer promo codes with percentage or flat-cent commission rules and redemption caps.",
    emptySummary: "creator and influencer promo code attribution rules",
  },
  {
    key: "r29-f54",
    code: "R29-F54",
    label: "Automated Conversion API (CAPI)",
    shortLabel: "Conversion API",
    endpoint: CONVERSION_COMMERCE_ENDPOINTS["r29-f54"],
    description:
      "Automate server-side conversion forwarding to Meta, Google, and TikTok CAPI with PII hashing and deduplication windows.",
    emptySummary: "automated Meta, Google, and TikTok CAPI connections",
  },
  {
    key: "r29-f55",
    code: "R29-F55",
    label: "Custom Branded Link-in-Bio Microsites",
    shortLabel: "Partner Microsites",
    endpoint: CONVERSION_COMMERCE_ENDPOINTS["r29-f55"],
    description:
      "Publish custom-domain link-in-bio partner microsites with theme presets, brand colors, and FTC disclosure banners.",
    emptySummary: "custom branded link-in-bio partner microsites",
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
): ConversionCommerceRecord {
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
      "experimentId",
      "webhookId",
      "promoId",
      "connectionId",
      "micrositeId",
      "recordId",
    ],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "experimentKey",
      "webhookKey",
      "promoCode",
      "connectionKey",
      "micrositeSlug",
      "displayTitle",
      "shortLinkSlug",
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
      "allocationMode",
      "processor",
      "commissionType",
      "adPlatform",
      "eventName",
      "themePreset",
      "customDomain",
      "controlUrl",
      "variantUrl",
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
  records: ConversionCommerceRecord[];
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
    "experiments",
    "webhooks",
    "promoCodes",
    "connections",
    "microsites",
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
        "Authentication required (401). Please sign in to manage conversion & commerce resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this conversion & commerce operation.",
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
        "Service temporarily degraded or unavailable (503). Conversion & commerce is running in fallback mode.",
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

export function ConversionCommerceClient({
  workspaceSlug,
  workspaceId,
}: ConversionCommerceClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch11FeatureKey>("r29-f51");
  const [records, setRecords] = useState<ConversionCommerceRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F51: Edge A/B Split Testing Links (Integrated w/ R16)
  const [f51ExperimentKey, setF51ExperimentKey] = useState<string>("");
  const [f51ShortLinkSlug, setF51ShortLinkSlug] = useState<string>("");
  const [f51ControlUrl, setF51ControlUrl] = useState<string>("");
  const [f51VariantUrl, setF51VariantUrl] = useState<string>("");
  const [f51TrafficSplitPct, setF51TrafficSplitPct] = useState<string>("50");
  const [f51AllocationMode, setF51AllocationMode] =
    useState<F51AllocationMode>("weighted");
  const [f51MinSampleSize, setF51MinSampleSize] = useState<string>("500");

  // F52: Multi-Processor Revenue Webhooks (Stripe / Paddle / Razorpay)
  const [f52WebhookKey, setF52WebhookKey] = useState<string>("");
  const [f52Processor, setF52Processor] = useState<F52Processor>("stripe");
  const [f52SigningSecretRef, setF52SigningSecretRef] = useState<string>("");
  const [f52EventTypes, setF52EventTypes] = useState<string>(
    "checkout.session.completed,invoice.paid",
  );
  const [f52Currency, setF52Currency] = useState<string>("USD");
  const [f52RetryLimit, setF52RetryLimit] = useState<string>("3");
  const [f52IdempotentWindowSeconds, setF52IdempotentWindowSeconds] =
    useState<string>("3600");

  // F53: Creator & Influencer Promo Code Attribution
  const [f53PromoCode, setF53PromoCode] = useState<string>("");
  const [f53CreatorId, setF53CreatorId] = useState<string>("");
  const [f53CommissionType, setF53CommissionType] =
    useState<F53CommissionType>("percentage");
  const [f53CommissionValue, setF53CommissionValue] = useState<string>("15");
  const [f53Currency, setF53Currency] = useState<string>("USD");
  const [f53AttributionWindowDays, setF53AttributionWindowDays] =
    useState<string>("30");
  const [f53MaxRedemptions, setF53MaxRedemptions] = useState<string>("0");

  // F54: Automated Conversion API (Meta / Google / TikTok CAPI)
  const [f54ConnectionKey, setF54ConnectionKey] = useState<string>("");
  const [f54AdPlatform, setF54AdPlatform] = useState<F54AdPlatform>("meta");
  const [f54PixelOrTagId, setF54PixelOrTagId] = useState<string>("");
  const [f54EventName, setF54EventName] = useState<F54EventName>("purchase");
  const [f54HashPii, setF54HashPii] = useState<boolean>(true);
  const [f54DedupeWindowMinutes, setF54DedupeWindowMinutes] =
    useState<string>("60");
  const [f54TestEventCode, setF54TestEventCode] = useState<string>("");

  // F55: Custom Branded Link-in-Bio Partner Microsites
  const [f55MicrositeSlug, setF55MicrositeSlug] = useState<string>("");
  const [f55PartnerId, setF55PartnerId] = useState<string>("");
  const [f55CustomDomain, setF55CustomDomain] = useState<string>("");
  const [f55DisplayTitle, setF55DisplayTitle] = useState<string>("");
  const [f55ThemePreset, setF55ThemePreset] =
    useState<F55ThemePreset>("minimal");
  const [f55PrimaryHex, setF55PrimaryHex] = useState<string>("#111827");
  const [f55ShowDisclosureBanner, setF55ShowDisclosureBanner] =
    useState<boolean>(true);

  let activeTab: ConversionCommerceFeatureTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f51") {
      if (
        f51ExperimentKey.trim().length === 0 ||
        f51ShortLinkSlug.trim().length === 0 ||
        f51ControlUrl.trim().length === 0 ||
        f51VariantUrl.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter experiment key, short link slug, control URL, and variant URL before creating.",
        });
        return;
      }
      const built = buildF51CreatePayload({
        workspaceId: resolvedWorkspaceId,
        experimentKey: f51ExperimentKey,
        shortLinkSlug: f51ShortLinkSlug,
        controlUrl: f51ControlUrl,
        variantUrl: f51VariantUrl,
        trafficSplitPct: f51TrafficSplitPct,
        allocationMode: f51AllocationMode,
        minSampleSize: f51MinSampleSize,
      });
      payload = built;
      displayLabel = built.experimentKey;
    } else if (activeTab.key === "r29-f52") {
      if (
        f52WebhookKey.trim().length === 0 ||
        f52SigningSecretRef.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a webhook key and a signing secret reference before creating.",
        });
        return;
      }
      const built = buildF52CreatePayload({
        workspaceId: resolvedWorkspaceId,
        webhookKey: f52WebhookKey,
        processor: f52Processor,
        signingSecretRef: f52SigningSecretRef,
        eventTypes: f52EventTypes,
        currency: f52Currency,
        retryLimit: f52RetryLimit,
        idempotentWindowSeconds: f52IdempotentWindowSeconds,
      });
      payload = built;
      displayLabel = built.webhookKey;
    } else if (activeTab.key === "r29-f53") {
      if (
        f53PromoCode.trim().length === 0 ||
        f53CreatorId.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a promo code and a creator ID before creating.",
        });
        return;
      }
      const built = buildF53CreatePayload({
        workspaceId: resolvedWorkspaceId,
        promoCode: f53PromoCode,
        creatorId: f53CreatorId,
        commissionType: f53CommissionType,
        commissionValue: f53CommissionValue,
        currency: f53Currency,
        attributionWindowDays: f53AttributionWindowDays,
        maxRedemptions: f53MaxRedemptions,
      });
      payload = built;
      displayLabel = built.promoCode;
    } else if (activeTab.key === "r29-f54") {
      if (
        f54ConnectionKey.trim().length === 0 ||
        f54PixelOrTagId.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a connection key and a pixel or tag ID before creating.",
        });
        return;
      }
      const built = buildF54CreatePayload({
        workspaceId: resolvedWorkspaceId,
        connectionKey: f54ConnectionKey,
        adPlatform: f54AdPlatform,
        pixelOrTagId: f54PixelOrTagId,
        eventName: f54EventName,
        hashPii: f54HashPii,
        dedupeWindowMinutes: f54DedupeWindowMinutes,
        testEventCode: f54TestEventCode,
      });
      payload = built;
      displayLabel = built.connectionKey;
    } else {
      if (
        f55MicrositeSlug.trim().length === 0 ||
        f55PartnerId.trim().length === 0 ||
        f55DisplayTitle.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter microsite slug, partner ID, and display title before creating.",
        });
        return;
      }
      const built = buildF55CreatePayload({
        workspaceId: resolvedWorkspaceId,
        micrositeSlug: f55MicrositeSlug,
        partnerId: f55PartnerId,
        customDomain: f55CustomDomain,
        displayTitle: f55DisplayTitle,
        themePreset: f55ThemePreset,
        primaryHex: f55PrimaryHex,
        showDisclosureBanner: f55ShowDisclosureBanner,
      });
      payload = built;
      displayLabel = built.micrositeSlug;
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
      if (activeTab.key === "r29-f51") {
        setF51ExperimentKey("");
        setF51ShortLinkSlug("");
        setF51ControlUrl("");
        setF51VariantUrl("");
      } else if (activeTab.key === "r29-f52") {
        setF52WebhookKey("");
        setF52SigningSecretRef("");
      } else if (activeTab.key === "r29-f53") {
        setF53PromoCode("");
        setF53CreatorId("");
      } else if (activeTab.key === "r29-f54") {
        setF54ConnectionKey("");
        setF54PixelOrTagId("");
        setF54TestEventCode("");
      } else {
        setF55MicrositeSlug("");
        setF55PartnerId("");
        setF55CustomDomain("");
        setF55DisplayTitle("");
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
    f51AllocationMode,
    f51ControlUrl,
    f51ExperimentKey,
    f51MinSampleSize,
    f51ShortLinkSlug,
    f51TrafficSplitPct,
    f51VariantUrl,
    f52Currency,
    f52EventTypes,
    f52IdempotentWindowSeconds,
    f52Processor,
    f52RetryLimit,
    f52SigningSecretRef,
    f52WebhookKey,
    f53AttributionWindowDays,
    f53CommissionType,
    f53CommissionValue,
    f53CreatorId,
    f53Currency,
    f53MaxRedemptions,
    f53PromoCode,
    f54AdPlatform,
    f54ConnectionKey,
    f54DedupeWindowMinutes,
    f54EventName,
    f54HashPii,
    f54PixelOrTagId,
    f54TestEventCode,
    f55CustomDomain,
    f55DisplayTitle,
    f55MicrositeSlug,
    f55PartnerId,
    f55PrimaryHex,
    f55ShowDisclosureBanner,
    f55ThemePreset,
    fetchRecords,
    resolvedWorkspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: ConversionCommerceRecord) => {
      const nextStatus = getConversionCommerceNextToggleStatus(record.status);
      const patchPayload = buildConversionCommercePatchPayload(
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
    async (record: ConversionCommerceRecord) => {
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
        aria-label="Conversion & Commerce Modules"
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
          {activeTab.key === "r29-f51" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f51-experiment-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Experiment Key
                </label>
                <input
                  id="f51-experiment-key"
                  type="text"
                  value={f51ExperimentKey}
                  onChange={(e) => setF51ExperimentKey(e.target.value)}
                  placeholder="exp-checkout-cta-v2"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f51-short-link-slug"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Short Link Slug
                </label>
                <input
                  id="f51-short-link-slug"
                  type="text"
                  value={f51ShortLinkSlug}
                  onChange={(e) => setF51ShortLinkSlug(e.target.value)}
                  placeholder="spring-offer"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f51-allocation-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Allocation Mode
                </label>
                <select
                  id="f51-allocation-mode"
                  value={f51AllocationMode}
                  onChange={(e) =>
                    setF51AllocationMode(e.target.value as F51AllocationMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="weighted">weighted</option>
                  <option value="bandit">bandit</option>
                  <option value="sticky_cookie">sticky_cookie</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f51-traffic-split"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Variant Split (%)
                </label>
                <input
                  id="f51-traffic-split"
                  type="number"
                  min={1}
                  max={99}
                  step={1}
                  value={f51TrafficSplitPct}
                  onChange={(e) => setF51TrafficSplitPct(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f51-control-url"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Control URL (A)
                </label>
                <input
                  id="f51-control-url"
                  type="url"
                  value={f51ControlUrl}
                  onChange={(e) => setF51ControlUrl(e.target.value)}
                  placeholder="https://example.com/landing-a"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f51-variant-url"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Variant URL (B)
                </label>
                <input
                  id="f51-variant-url"
                  type="url"
                  value={f51VariantUrl}
                  onChange={(e) => setF51VariantUrl(e.target.value)}
                  placeholder="https://example.com/landing-b"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f51-min-sample"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Min Sample Size
                </label>
                <input
                  id="f51-min-sample"
                  type="number"
                  min={10}
                  max={1000000}
                  step={1}
                  value={f51MinSampleSize}
                  onChange={(e) => setF51MinSampleSize(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f52" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f52-webhook-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Webhook Key
                </label>
                <input
                  id="f52-webhook-key"
                  type="text"
                  value={f52WebhookKey}
                  onChange={(e) => setF52WebhookKey(e.target.value)}
                  placeholder="rev-stripe-prod-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f52-processor"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Payment Processor
                </label>
                <select
                  id="f52-processor"
                  value={f52Processor}
                  onChange={(e) =>
                    setF52Processor(e.target.value as F52Processor)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="stripe">stripe</option>
                  <option value="paddle">paddle</option>
                  <option value="razorpay">razorpay</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f52-secret-ref"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Signing Secret Ref
                </label>
                <input
                  id="f52-secret-ref"
                  type="text"
                  value={f52SigningSecretRef}
                  onChange={(e) => setF52SigningSecretRef(e.target.value)}
                  placeholder="vault://webhooks/stripe-whsec-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f52-event-types"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Event Types (comma-separated)
                </label>
                <input
                  id="f52-event-types"
                  type="text"
                  value={f52EventTypes}
                  onChange={(e) => setF52EventTypes(e.target.value)}
                  placeholder="checkout.session.completed,invoice.paid"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f52-currency"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Currency (ISO 4217)
                </label>
                <input
                  id="f52-currency"
                  type="text"
                  maxLength={3}
                  value={f52Currency}
                  onChange={(e) => setF52Currency(e.target.value)}
                  placeholder="USD"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm uppercase focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f52-retry-limit"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Retry Limit (0-10)
                </label>
                <input
                  id="f52-retry-limit"
                  type="number"
                  min={0}
                  max={10}
                  step={1}
                  value={f52RetryLimit}
                  onChange={(e) => setF52RetryLimit(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f52-idempotent-window"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Idempotent Window (sec)
                </label>
                <input
                  id="f52-idempotent-window"
                  type="number"
                  min={60}
                  max={86400}
                  step={1}
                  value={f52IdempotentWindowSeconds}
                  onChange={(e) =>
                    setF52IdempotentWindowSeconds(e.target.value)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f53" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f53-promo-code"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Promo Code
                </label>
                <input
                  id="f53-promo-code"
                  type="text"
                  value={f53PromoCode}
                  onChange={(e) => setF53PromoCode(e.target.value)}
                  placeholder="CREATOR20"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm uppercase focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f53-creator-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Creator ID
                </label>
                <input
                  id="f53-creator-id"
                  type="text"
                  value={f53CreatorId}
                  onChange={(e) => setF53CreatorId(e.target.value)}
                  placeholder="crt_01example"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f53-commission-type"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Commission Type
                </label>
                <select
                  id="f53-commission-type"
                  value={f53CommissionType}
                  onChange={(e) =>
                    setF53CommissionType(e.target.value as F53CommissionType)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="percentage">percentage</option>
                  <option value="flat_cents">flat_cents</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f53-commission-value"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Commission Value
                </label>
                <input
                  id="f53-commission-value"
                  type="number"
                  min={1}
                  step={1}
                  value={f53CommissionValue}
                  onChange={(e) => setF53CommissionValue(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f53-currency"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Currency (ISO 4217)
                </label>
                <input
                  id="f53-currency"
                  type="text"
                  maxLength={3}
                  value={f53Currency}
                  onChange={(e) => setF53Currency(e.target.value)}
                  placeholder="USD"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm uppercase focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f53-window-days"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Attribution Window (days)
                </label>
                <input
                  id="f53-window-days"
                  type="number"
                  min={1}
                  max={365}
                  step={1}
                  value={f53AttributionWindowDays}
                  onChange={(e) => setF53AttributionWindowDays(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f53-max-redemptions"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Max Redemptions (0 = unlimited)
                </label>
                <input
                  id="f53-max-redemptions"
                  type="number"
                  min={0}
                  max={10000000}
                  step={1}
                  value={f53MaxRedemptions}
                  onChange={(e) => setF53MaxRedemptions(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f54" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f54-connection-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Connection Key
                </label>
                <input
                  id="f54-connection-key"
                  type="text"
                  value={f54ConnectionKey}
                  onChange={(e) => setF54ConnectionKey(e.target.value)}
                  placeholder="capi-meta-purchase-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f54-ad-platform"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Ad Platform
                </label>
                <select
                  id="f54-ad-platform"
                  value={f54AdPlatform}
                  onChange={(e) =>
                    setF54AdPlatform(e.target.value as F54AdPlatform)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="meta">meta</option>
                  <option value="google">google</option>
                  <option value="tiktok">tiktok</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f54-pixel-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Pixel / Tag ID
                </label>
                <input
                  id="f54-pixel-id"
                  type="text"
                  value={f54PixelOrTagId}
                  onChange={(e) => setF54PixelOrTagId(e.target.value)}
                  placeholder="123456789012345"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f54-event-name"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Conversion Event
                </label>
                <select
                  id="f54-event-name"
                  value={f54EventName}
                  onChange={(e) =>
                    setF54EventName(e.target.value as F54EventName)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="purchase">purchase</option>
                  <option value="lead">lead</option>
                  <option value="signup">signup</option>
                  <option value="add_to_cart">add_to_cart</option>
                  <option value="checkout_started">checkout_started</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f54-dedupe-minutes"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Dedupe Window (min)
                </label>
                <input
                  id="f54-dedupe-minutes"
                  type="number"
                  min={1}
                  max={1440}
                  step={1}
                  value={f54DedupeWindowMinutes}
                  onChange={(e) => setF54DedupeWindowMinutes(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f54-test-event-code"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Test Event Code (optional)
                </label>
                <input
                  id="f54-test-event-code"
                  type="text"
                  value={f54TestEventCode}
                  onChange={(e) => setF54TestEventCode(e.target.value)}
                  placeholder="TEST12345"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f54-hash-pii"
                    type="checkbox"
                    checked={f54HashPii}
                    onChange={(e) => setF54HashPii(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  SHA-256 Hash PII
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f55" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f55-microsite-slug"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Microsite Slug
                </label>
                <input
                  id="f55-microsite-slug"
                  type="text"
                  value={f55MicrositeSlug}
                  onChange={(e) => setF55MicrositeSlug(e.target.value)}
                  placeholder="partner-hub"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f55-partner-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Partner ID
                </label>
                <input
                  id="f55-partner-id"
                  type="text"
                  value={f55PartnerId}
                  onChange={(e) => setF55PartnerId(e.target.value)}
                  placeholder="prt_01example"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f55-display-title"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Display Title
                </label>
                <input
                  id="f55-display-title"
                  type="text"
                  value={f55DisplayTitle}
                  onChange={(e) => setF55DisplayTitle(e.target.value)}
                  placeholder="Acme Partner Links"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f55-custom-domain"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Custom Domain
                </label>
                <input
                  id="f55-custom-domain"
                  type="text"
                  value={f55CustomDomain}
                  onChange={(e) => setF55CustomDomain(e.target.value)}
                  placeholder="links.partner.example"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f55-theme-preset"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Theme Preset
                </label>
                <select
                  id="f55-theme-preset"
                  value={f55ThemePreset}
                  onChange={(e) =>
                    setF55ThemePreset(e.target.value as F55ThemePreset)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="minimal">minimal</option>
                  <option value="editorial">editorial</option>
                  <option value="bold">bold</option>
                  <option value="dark">dark</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f55-primary-hex"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Primary Hex
                </label>
                <input
                  id="f55-primary-hex"
                  type="text"
                  value={f55PrimaryHex}
                  onChange={(e) => setF55PrimaryHex(e.target.value)}
                  placeholder="#111827"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f55-disclosure-banner"
                    type="checkbox"
                    checked={f55ShowDisclosureBanner}
                    onChange={(e) =>
                      setF55ShowDisclosureBanner(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Show Disclosure Banner
                </label>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <label
                htmlFor="cc-idempotency-key"
                className="mb-1 block text-xs font-medium text-neutral-600"
              >
                Optional Idempotency-Key
              </label>
              <input
                id="cc-idempotency-key"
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
                  const nextStatus = getConversionCommerceNextToggleStatus(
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
