"use client";

import { useState, useEffect, useCallback } from "react";
import {
  GROWTH_ATTRIBUTION_ENDPOINTS,
  buildF41CreatePayload,
  buildF42CreatePayload,
  buildF43CreatePayload,
  buildF44CreatePayload,
  buildF45CreatePayload,
  buildGrowthAttributionPatchPayload,
  getGrowthAttributionNextToggleStatus,
  type Batch9FeatureKey,
  type F42ConsentMode,
  type F43FairUseTier,
  type F43KycStatus,
  type F44PayoutRail,
  type F44TaxFormType,
} from "./growth-attribution-payloads";

export interface GrowthAttributionClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface GrowthAttributionFeatureTabConfig {
  key: Batch9FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface GrowthAttributionRecord {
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

const FEATURE_TABS: ReadonlyArray<GrowthAttributionFeatureTabConfig> = [
  {
    key: "r29-f41",
    code: "R29-F41",
    label: "Anycast Edge Redirect Cache",
    shortLabel: "Edge Cache",
    endpoint: GROWTH_ATTRIBUTION_ENDPOINTS["r29-f41"],
    description:
      "Configure sub-12ms anycast edge redirect routes backed by Redis cache with PoP region affinity, RTT budgets, and SWR TTLs.",
    emptySummary: "sub-12ms anycast edge redirect Redis cache routes",
  },
  {
    key: "r29-f42",
    code: "R29-F42",
    label: "Server-Side Attribution SDK",
    shortLabel: "Attribution SDK",
    endpoint: GROWTH_ATTRIBUTION_ENDPOINTS["r29-f42"],
    description:
      "Manage first-party server-side attribution SDK keys, CNAME hosts, consent modes, and probabilistic fallback settings.",
    emptySummary: "server-side first-party attribution SDK records",
  },
  {
    key: "r29-f43",
    code: "R29-F43",
    label: "Affiliate Partner Portal",
    shortLabel: "Partner Portal",
    endpoint: GROWTH_ATTRIBUTION_ENDPOINTS["r29-f43"],
    description:
      "Operate zero-GMV-tax affiliate partner portals with custom domains, fair-use tiers, and KYC verification states.",
    emptySummary: "zero-GMV-tax affiliate partner portal records",
  },
  {
    key: "r29-f44",
    code: "R29-F44",
    label: "Automated Tax Payouts (R20)",
    shortLabel: "Payouts & Tax",
    endpoint: GROWTH_ATTRIBUTION_ENDPOINTS["r29-f44"],
    description:
      "Schedule automated W-8/W-9 partner payouts via R20 with payout rails, tax form types, currencies, and cent-denominated amounts.",
    emptySummary: "automated W-8/W-9 payout records",
  },
  {
    key: "r29-f45",
    code: "R29-F45",
    label: "Deferred Mobile Deep Linking",
    shortLabel: "Deep Linking",
    endpoint: GROWTH_ATTRIBUTION_ENDPOINTS["r29-f45"],
    description:
      "Manage iOS/Android deferred deep-link apps with bundle IDs, package names, SKAdNetwork IDs, and fallback URLs.",
    emptySummary: "deferred mobile deep linking app records",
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

function normalizeRecord(raw: unknown, index: number): GrowthAttributionRecord {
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
    ["id", "routeId", "sdkId", "partnerId", "payoutId", "appId", "recordId"],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "routeKey",
      "sdkKey",
      "partnerSlug",
      "payoutKey",
      "appKey",
      "cnameHost",
      "portalDomain",
      "iosBundleId",
      "androidPackage",
      "name",
      "title",
    ],
    id,
  );
  const status = readString(
    raw,
    ["status", "kycStatus", "state"],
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
      "popRegion",
      "originUrl",
      "cnameHost",
      "consentMode",
      "portalDomain",
      "fairUseTier",
      "payoutRail",
      "taxFormType",
      "fallbackUrl",
      "iosBundleId",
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
  records: GrowthAttributionRecord[];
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
    "routes",
    "sdks",
    "partners",
    "payouts",
    "apps",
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
        "Authentication required (401). Please sign in to manage growth & attribution resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this growth & attribution operation.",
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
        "Service temporarily degraded or unavailable (503). Growth & attribution is running in fallback mode.",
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

export function GrowthAttributionClient({
  workspaceSlug,
  workspaceId,
}: GrowthAttributionClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch9FeatureKey>("r29-f41");
  const [records, setRecords] = useState<GrowthAttributionRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F41: Sub-12ms Anycast Edge Redirect Redis Cache
  const [f41RouteKey, setF41RouteKey] = useState<string>("");
  const [f41OriginUrl, setF41OriginUrl] = useState<string>("");
  const [f41PopRegion, setF41PopRegion] = useState<string>("iad");
  const [f41RttBudgetMs, setF41RttBudgetMs] = useState<string>("12");
  const [f41SwrTtlSeconds, setF41SwrTtlSeconds] = useState<string>("60");

  // F42: Server-Side First-Party Attribution SDK
  const [f42SdkKey, setF42SdkKey] = useState<string>("");
  const [f42CnameHost, setF42CnameHost] = useState<string>("");
  const [f42ConsentMode, setF42ConsentMode] =
    useState<F42ConsentMode>("strict");
  const [f42ProbabilisticFallback, setF42ProbabilisticFallback] =
    useState<boolean>(false);

  // F43: Zero-GMV-Tax Affiliate Partner Portal
  const [f43PartnerSlug, setF43PartnerSlug] = useState<string>("");
  const [f43PortalDomain, setF43PortalDomain] = useState<string>("");
  const [f43FairUseTier, setF43FairUseTier] =
    useState<F43FairUseTier>("growth");
  const [f43KycStatus, setF43KycStatus] = useState<F43KycStatus>("pending");

  // F44: Automated Payouts W-8/W-9 Tax via R20
  const [f44PayoutKey, setF44PayoutKey] = useState<string>("");
  const [f44PartnerId, setF44PartnerId] = useState<string>("");
  const [f44TaxFormType, setF44TaxFormType] = useState<F44TaxFormType>("W-9");
  const [f44TaxTinPlaintext, setF44TaxTinPlaintext] = useState<string>("");
  const [f44PayoutRail, setF44PayoutRail] = useState<F44PayoutRail>("ach");
  const [f44Currency, setF44Currency] = useState<string>("USD");
  const [f44AmountCents, setF44AmountCents] = useState<string>("10000");

  // F45: Deferred Mobile Deep Linking (iOS/Android)
  const [f45AppKey, setF45AppKey] = useState<string>("");
  const [f45IosBundleId, setF45IosBundleId] = useState<string>("");
  const [f45AndroidPackage, setF45AndroidPackage] = useState<string>("");
  const [f45SkadNetworkId, setF45SkadNetworkId] = useState<string>("");
  const [f45FallbackUrl, setF45FallbackUrl] = useState<string>("");

  let activeTab: GrowthAttributionFeatureTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f41") {
      if (
        f41RouteKey.trim().length === 0 ||
        f41OriginUrl.trim().length === 0 ||
        f41PopRegion.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter route key, origin URL, and PoP region before creating.",
        });
        return;
      }
      const built = buildF41CreatePayload({
        workspaceId: resolvedWorkspaceId,
        routeKey: f41RouteKey,
        originUrl: f41OriginUrl,
        popRegion: f41PopRegion,
        rttBudgetMs: f41RttBudgetMs,
        swrTtlSeconds: f41SwrTtlSeconds,
      });
      payload = built;
      displayLabel = built.routeKey;
    } else if (activeTab.key === "r29-f42") {
      if (f42SdkKey.trim().length === 0 || f42CnameHost.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both an SDK key and a CNAME host before creating.",
        });
        return;
      }
      const built = buildF42CreatePayload({
        workspaceId: resolvedWorkspaceId,
        sdkKey: f42SdkKey,
        cnameHost: f42CnameHost,
        consentMode: f42ConsentMode,
        probabilisticFallback: f42ProbabilisticFallback,
      });
      payload = built;
      displayLabel = built.sdkKey;
    } else if (activeTab.key === "r29-f43") {
      if (
        f43PartnerSlug.trim().length === 0 ||
        f43PortalDomain.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a partner slug and a portal domain before creating.",
        });
        return;
      }
      const built = buildF43CreatePayload({
        workspaceId: resolvedWorkspaceId,
        partnerSlug: f43PartnerSlug,
        portalDomain: f43PortalDomain,
        fairUseTier: f43FairUseTier,
        kycStatus: f43KycStatus,
      });
      payload = built;
      displayLabel = built.partnerSlug;
    } else if (activeTab.key === "r29-f44") {
      if (
        f44PayoutKey.trim().length === 0 ||
        f44PartnerId.trim().length === 0 ||
        f44TaxTinPlaintext.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter payout key, partner ID, and tax TIN before creating.",
        });
        return;
      }
      const built = buildF44CreatePayload({
        workspaceId: resolvedWorkspaceId,
        payoutKey: f44PayoutKey,
        partnerId: f44PartnerId,
        taxFormType: f44TaxFormType,
        taxTinPlaintext: f44TaxTinPlaintext,
        payoutRail: f44PayoutRail,
        currency: f44Currency,
        amountCents: f44AmountCents,
      });
      payload = built;
      displayLabel = built.payoutKey;
    } else {
      if (f45AppKey.trim().length === 0 || f45FallbackUrl.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both an app key and a fallback URL before creating.",
        });
        return;
      }
      const built = buildF45CreatePayload({
        workspaceId: resolvedWorkspaceId,
        appKey: f45AppKey,
        iosBundleId: f45IosBundleId,
        androidPackage: f45AndroidPackage,
        skadNetworkId: f45SkadNetworkId,
        fallbackUrl: f45FallbackUrl,
      });
      payload = built;
      displayLabel = built.appKey;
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
      if (activeTab.key === "r29-f41") {
        setF41RouteKey("");
        setF41OriginUrl("");
      } else if (activeTab.key === "r29-f42") {
        setF42SdkKey("");
        setF42CnameHost("");
      } else if (activeTab.key === "r29-f43") {
        setF43PartnerSlug("");
        setF43PortalDomain("");
      } else if (activeTab.key === "r29-f44") {
        setF44PayoutKey("");
        setF44PartnerId("");
        setF44TaxTinPlaintext("");
      } else {
        setF45AppKey("");
        setF45IosBundleId("");
        setF45AndroidPackage("");
        setF45SkadNetworkId("");
        setF45FallbackUrl("");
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
    f41OriginUrl,
    f41PopRegion,
    f41RouteKey,
    f41RttBudgetMs,
    f41SwrTtlSeconds,
    f42CnameHost,
    f42ConsentMode,
    f42ProbabilisticFallback,
    f42SdkKey,
    f43FairUseTier,
    f43KycStatus,
    f43PartnerSlug,
    f43PortalDomain,
    f44AmountCents,
    f44Currency,
    f44PartnerId,
    f44PayoutKey,
    f44PayoutRail,
    f44TaxFormType,
    f44TaxTinPlaintext,
    f45AndroidPackage,
    f45AppKey,
    f45FallbackUrl,
    f45IosBundleId,
    f45SkadNetworkId,
    fetchRecords,
    resolvedWorkspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: GrowthAttributionRecord) => {
      const nextStatus = getGrowthAttributionNextToggleStatus(record.status);
      const patchPayload = buildGrowthAttributionPatchPayload(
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
    async (record: GrowthAttributionRecord) => {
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
        aria-label="Growth & Attribution Modules"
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
          {activeTab.key === "r29-f41" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f41-route-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Route Key
                </label>
                <input
                  id="f41-route-key"
                  type="text"
                  value={f41RouteKey}
                  onChange={(e) => setF41RouteKey(e.target.value)}
                  placeholder="edge-route-us-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f41-origin-url"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Origin URL
                </label>
                <input
                  id="f41-origin-url"
                  type="url"
                  value={f41OriginUrl}
                  onChange={(e) => setF41OriginUrl(e.target.value)}
                  placeholder="https://origin.example.com"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f41-pop-region"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  PoP Region
                </label>
                <input
                  id="f41-pop-region"
                  type="text"
                  value={f41PopRegion}
                  onChange={(e) => setF41PopRegion(e.target.value)}
                  placeholder="iad"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f41-rtt-budget-ms"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  RTT Budget (ms)
                </label>
                <input
                  id="f41-rtt-budget-ms"
                  type="number"
                  min={1}
                  max={5000}
                  step={1}
                  value={f41RttBudgetMs}
                  onChange={(e) => setF41RttBudgetMs(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f41-swr-ttl-seconds"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  SWR TTL (seconds)
                </label>
                <input
                  id="f41-swr-ttl-seconds"
                  type="number"
                  min={1}
                  max={86400}
                  step={1}
                  value={f41SwrTtlSeconds}
                  onChange={(e) => setF41SwrTtlSeconds(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f42" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f42-sdk-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  SDK Key
                </label>
                <input
                  id="f42-sdk-key"
                  type="text"
                  value={f42SdkKey}
                  onChange={(e) => setF42SdkKey(e.target.value)}
                  placeholder="sdk-1p-prod-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f42-cname-host"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  CNAME Host
                </label>
                <input
                  id="f42-cname-host"
                  type="text"
                  value={f42CnameHost}
                  onChange={(e) => setF42CnameHost(e.target.value)}
                  placeholder="trk.example.com"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f42-consent-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Consent Mode
                </label>
                <select
                  id="f42-consent-mode"
                  value={f42ConsentMode}
                  onChange={(e) =>
                    setF42ConsentMode(e.target.value as F42ConsentMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="strict">strict</option>
                  <option value="balanced">balanced</option>
                  <option value="opt-out">opt-out</option>
                </select>
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f42-probabilistic-fallback"
                    type="checkbox"
                    checked={f42ProbabilisticFallback}
                    onChange={(e) =>
                      setF42ProbabilisticFallback(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Probabilistic Fallback
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f43" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f43-partner-slug"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Partner Slug
                </label>
                <input
                  id="f43-partner-slug"
                  type="text"
                  value={f43PartnerSlug}
                  onChange={(e) => setF43PartnerSlug(e.target.value)}
                  placeholder="acme-affiliates"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f43-portal-domain"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Portal Domain
                </label>
                <input
                  id="f43-portal-domain"
                  type="text"
                  value={f43PortalDomain}
                  onChange={(e) => setF43PortalDomain(e.target.value)}
                  placeholder="partners.example.com"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f43-fair-use-tier"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Fair-Use Tier
                </label>
                <select
                  id="f43-fair-use-tier"
                  value={f43FairUseTier}
                  onChange={(e) =>
                    setF43FairUseTier(e.target.value as F43FairUseTier)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="starter">starter</option>
                  <option value="growth">growth</option>
                  <option value="scale">scale</option>
                  <option value="enterprise">enterprise</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f43-kyc-status"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  KYC Status
                </label>
                <select
                  id="f43-kyc-status"
                  value={f43KycStatus}
                  onChange={(e) =>
                    setF43KycStatus(e.target.value as F43KycStatus)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="pending">pending</option>
                  <option value="verified">verified</option>
                  <option value="rejected">rejected</option>
                </select>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f44" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f44-payout-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Payout Key
                </label>
                <input
                  id="f44-payout-key"
                  type="text"
                  value={f44PayoutKey}
                  onChange={(e) => setF44PayoutKey(e.target.value)}
                  placeholder="payout-2026-q4-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f44-partner-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Partner ID
                </label>
                <input
                  id="f44-partner-id"
                  type="text"
                  value={f44PartnerId}
                  onChange={(e) => setF44PartnerId(e.target.value)}
                  placeholder="prt_01example"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f44-tax-form-type"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Tax Form Type
                </label>
                <select
                  id="f44-tax-form-type"
                  value={f44TaxFormType}
                  onChange={(e) =>
                    setF44TaxFormType(e.target.value as F44TaxFormType)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="W-9">W-9</option>
                  <option value="W-8BEN">W-8BEN</option>
                  <option value="W-8BEN-E">W-8BEN-E</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f44-tax-tin-plaintext"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Tax TIN (masked input)
                </label>
                <input
                  id="f44-tax-tin-plaintext"
                  type="password"
                  autoComplete="off"
                  value={f44TaxTinPlaintext}
                  onChange={(e) => setF44TaxTinPlaintext(e.target.value)}
                  placeholder="Enter TIN for encrypted storage"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f44-payout-rail"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Payout Rail
                </label>
                <select
                  id="f44-payout-rail"
                  value={f44PayoutRail}
                  onChange={(e) =>
                    setF44PayoutRail(e.target.value as F44PayoutRail)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="ach">ach</option>
                  <option value="wire">wire</option>
                  <option value="sepa">sepa</option>
                  <option value="wise">wise</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f44-currency"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Currency (ISO 4217)
                </label>
                <input
                  id="f44-currency"
                  type="text"
                  maxLength={3}
                  value={f44Currency}
                  onChange={(e) => setF44Currency(e.target.value)}
                  placeholder="USD"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm uppercase focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f44-amount-cents"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Amount (cents)
                </label>
                <input
                  id="f44-amount-cents"
                  type="number"
                  min={1}
                  step={1}
                  value={f44AmountCents}
                  onChange={(e) => setF44AmountCents(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTab.key === "r29-f45" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label
                  htmlFor="f45-app-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  App Key
                </label>
                <input
                  id="f45-app-key"
                  type="text"
                  value={f45AppKey}
                  onChange={(e) => setF45AppKey(e.target.value)}
                  placeholder="mobile-flagship-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f45-ios-bundle-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  iOS Bundle ID
                </label>
                <input
                  id="f45-ios-bundle-id"
                  type="text"
                  value={f45IosBundleId}
                  onChange={(e) => setF45IosBundleId(e.target.value)}
                  placeholder="com.example.app"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f45-android-package"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Android Package
                </label>
                <input
                  id="f45-android-package"
                  type="text"
                  value={f45AndroidPackage}
                  onChange={(e) => setF45AndroidPackage(e.target.value)}
                  placeholder="com.example.android"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f45-skad-network-id"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  SKAdNetwork ID
                </label>
                <input
                  id="f45-skad-network-id"
                  type="text"
                  value={f45SkadNetworkId}
                  onChange={(e) => setF45SkadNetworkId(e.target.value)}
                  placeholder="cstr6suwn9.skadnetwork"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f45-fallback-url"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Fallback URL
                </label>
                <input
                  id="f45-fallback-url"
                  type="url"
                  value={f45FallbackUrl}
                  onChange={(e) => setF45FallbackUrl(e.target.value)}
                  placeholder="https://example.com/download"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <label
                htmlFor="ga-idempotency-key"
                className="mb-1 block text-xs font-medium text-neutral-600"
              >
                Optional Idempotency-Key
              </label>
              <input
                id="ga-idempotency-key"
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
                  const nextStatus = getGrowthAttributionNextToggleStatus(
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
                            record.status === "rejected" ||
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
