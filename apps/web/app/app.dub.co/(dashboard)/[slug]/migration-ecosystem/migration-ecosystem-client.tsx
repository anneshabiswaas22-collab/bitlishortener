"use client";

import { useState, useEffect, useCallback } from "react";
import {
  MIGRATION_ECOSYSTEM_ENDPOINTS,
  buildF66CreatePayload,
  buildF67CreatePayload,
  buildF68CreatePayload,
  buildF69CreatePayload,
  buildF70CreatePayload,
  buildMigrationEcosystemPatchPayload,
  getMigrationEcosystemNextToggleStatus,
  type Batch14FeatureKey,
  type F66MigrationMode,
  type F66SourcePlatform,
  type F67Category,
  type F67VisibilityMode,
  type F68BillingMode,
  type F68SeatTier,
  type F69AspectRatio,
  type F69CardTheme,
  type F70AuthMode,
  type F70EndpointScope,
} from "./migration-ecosystem-payloads";

export interface MigrationEcosystemClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface MigrationEcosystemTabConfig {
  key: Batch14FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface MigrationEcosystemRecord {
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

const FEATURE_TABS: ReadonlyArray<MigrationEcosystemTabConfig> = [
  {
    key: "r29-f66",
    code: "R29-F66",
    label: "One-Click Bitly, Rebrandly & Dub Zero-Downtime Import",
    shortLabel: "Zero-Downtime Import",
    endpoint: MIGRATION_ECOSYSTEM_ENDPOINTS["r29-f66"],
    description:
      "Migrate links, domains, and historical analytics from Bitly, Rebrandly, Dub, or CSV with shadow sync and verified zero-downtime cutovers.",
    emptySummary: "zero-downtime import jobs",
  },
  {
    key: "r29-f67",
    code: "R29-F67",
    label: "Affiliate Marketplace & Opt-In Partner Discovery",
    shortLabel: "Affiliate Marketplace",
    endpoint: MIGRATION_ECOSYSTEM_ENDPOINTS["r29-f67"],
    description:
      "Publish opt-in affiliate program listings with commission tiers, regional targeting, and automated verification approval rules.",
    emptySummary: "affiliate marketplace discovery listings",
  },
  {
    key: "r29-f68",
    code: "R29-F68",
    label: "Agency Multi-Client Workspace & Unified Billing",
    shortLabel: "Agency Billing",
    endpoint: MIGRATION_ECOSYSTEM_ENDPOINTS["r29-f68"],
    description:
      "Provision multi-client agency workspaces with shared domain pools, seat limits, and unified or passthrough billing models.",
    emptySummary: "agency multi-client workspace billing configs",
  },
  {
    key: "r29-f69",
    code: "R29-F69",
    label: "OpenGraph Dynamic Social Preview Card Generator",
    shortLabel: "OG Preview Cards",
    endpoint: MIGRATION_ECOSYSTEM_ENDPOINTS["r29-f69"],
    description:
      "Configure dynamic OpenGraph social preview card templates with themes, aspect ratios, brand accents, and edge cache TTLs.",
    emptySummary: "dynamic OpenGraph social preview card templates",
  },
  {
    key: "r29-f70",
    code: "R29-F70",
    label: "MCP Server Agentic Link & Attribution Ops",
    shortLabel: "MCP Agentic Ops",
    endpoint: MIGRATION_ECOSYSTEM_ENDPOINTS["r29-f70"],
    description:
      "Manage scoped MCP server bindings for agentic link and attribution operations with auth policies, tool allowlists, and approval gates.",
    emptySummary: "MCP server agentic link and attribution ops configs",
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
): MigrationEcosystemRecord {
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
      "importId",
      "listingId",
      "agencyId",
      "templateId",
      "serverId",
      "recordId",
    ],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "importKey",
      "listingSlug",
      "listingTitle",
      "agencyKey",
      "clientName",
      "templateKey",
      "templateTitle",
      "serverKey",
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
      "sourcePlatform",
      "migrationMode",
      "sourceDomain",
      "category",
      "visibilityMode",
      "billingMode",
      "seatTier",
      "cardTheme",
      "aspectRatio",
      "endpointScope",
      "authMode",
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
  records: MigrationEcosystemRecord[];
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
    "imports",
    "listings",
    "agencies",
    "templates",
    "servers",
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
        "Authentication required (401). Please sign in to manage migration and ecosystem resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this migration ecosystem operation.",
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
        "Service temporarily degraded or unavailable (503). Migration ecosystem is running in fallback mode.",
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

export function MigrationEcosystemClient({
  workspaceSlug,
  workspaceId,
}: MigrationEcosystemClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch14FeatureKey>("r29-f66");
  const [records, setRecords] = useState<MigrationEcosystemRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F66: One-Click Bitly, Rebrandly & Dub Zero-Downtime Import
  const [f66ImportKey, setF66ImportKey] = useState<string>("");
  const [f66SourcePlatform, setF66SourcePlatform] =
    useState<F66SourcePlatform>("bitly");
  const [f66MigrationMode, setF66MigrationMode] = useState<F66MigrationMode>(
    "zero_downtime_cutover",
  );
  const [f66SourceDomain, setF66SourceDomain] = useState<string>("");
  const [f66BatchSize, setF66BatchSize] = useState<string>("1000");
  const [f66PreserveAnalyticsHistory, setF66PreserveAnalyticsHistory] =
    useState<boolean>(true);
  const [f66CutoverVerified, setF66CutoverVerified] = useState<boolean>(false);

  // F67: Affiliate Marketplace & Opt-In Partner Discovery
  const [f67ListingSlug, setF67ListingSlug] = useState<string>("");
  const [f67ListingTitle, setF67ListingTitle] = useState<string>("");
  const [f67Category, setF67Category] = useState<F67Category>("saas");
  const [f67VisibilityMode, setF67VisibilityMode] =
    useState<F67VisibilityMode>("public_marketplace");
  const [f67CommissionRateBps, setF67CommissionRateBps] =
    useState<string>("2000");
  const [f67GeoTargets, setF67GeoTargets] = useState<string>("US,CA,GB");
  const [f67AutoApproveVerified, setF67AutoApproveVerified] =
    useState<boolean>(false);

  // F68: Agency Multi-Client Workspace & Unified Billing
  const [f68AgencyKey, setF68AgencyKey] = useState<string>("");
  const [f68ClientName, setF68ClientName] = useState<string>("");
  const [f68BillingMode, setF68BillingMode] =
    useState<F68BillingMode>("unified_invoice");
  const [f68SeatTier, setF68SeatTier] = useState<F68SeatTier>("growth");
  const [f68ClientSeatLimit, setF68ClientSeatLimit] = useState<string>("25");
  const [f68SharedDomainPool, setF68SharedDomainPool] = useState<string>("");
  const [f68ConsolidateUsageMetering, setF68ConsolidateUsageMetering] =
    useState<boolean>(true);

  // F69: OpenGraph Dynamic Social Preview Card Generator
  const [f69TemplateKey, setF69TemplateKey] = useState<string>("");
  const [f69TemplateTitle, setF69TemplateTitle] = useState<string>("");
  const [f69CardTheme, setF69CardTheme] =
    useState<F69CardTheme>("minimal_light");
  const [f69AspectRatio, setF69AspectRatio] =
    useState<F69AspectRatio>("1200x630");
  const [f69BrandAccentHex, setF69BrandAccentHex] = useState<string>("#111827");
  const [f69CacheTtlSeconds, setF69CacheTtlSeconds] = useState<string>("3600");
  const [f69IncludeDynamicMetrics, setF69IncludeDynamicMetrics] =
    useState<boolean>(true);

  // F70: MCP Server Agentic Link & Attribution Ops
  const [f70ServerKey, setF70ServerKey] = useState<string>("");
  const [f70EndpointScope, setF70EndpointScope] =
    useState<F70EndpointScope>("links_read");
  const [f70AuthMode, setF70AuthMode] = useState<F70AuthMode>("oauth_pkce");
  const [f70AllowedTools, setF70AllowedTools] = useState<string>(
    "list_links,get_attribution_report",
  );
  const [f70RateLimitRpm, setF70RateLimitRpm] = useState<string>("120");
  const [f70RequireHumanApproval, setF70RequireHumanApproval] =
    useState<boolean>(true);
  const [f70DryRunOnly, setF70DryRunOnly] = useState<boolean>(false);

  let activeTab: MigrationEcosystemTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f66") {
      if (
        f66ImportKey.trim().length === 0 ||
        f66SourceDomain.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both an import key and a source domain before creating.",
        });
        return;
      }
      const built = buildF66CreatePayload({
        workspaceId: resolvedWorkspaceId,
        importKey: f66ImportKey,
        sourcePlatform: f66SourcePlatform,
        migrationMode: f66MigrationMode,
        sourceDomain: f66SourceDomain,
        batchSize: f66BatchSize,
        preserveAnalyticsHistory: f66PreserveAnalyticsHistory,
        cutoverVerified: f66CutoverVerified,
      });
      payload = built;
      displayLabel = built.importKey;
    } else if (activeTab.key === "r29-f67") {
      if (
        f67ListingSlug.trim().length === 0 ||
        f67ListingTitle.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a listing slug and a listing title before creating.",
        });
        return;
      }
      const built = buildF67CreatePayload({
        workspaceId: resolvedWorkspaceId,
        listingSlug: f67ListingSlug,
        listingTitle: f67ListingTitle,
        category: f67Category,
        visibilityMode: f67VisibilityMode,
        commissionRateBps: f67CommissionRateBps,
        geoTargets: f67GeoTargets,
        autoApproveVerified: f67AutoApproveVerified,
      });
      payload = built;
      displayLabel = built.listingSlug;
    } else if (activeTab.key === "r29-f68") {
      if (
        f68AgencyKey.trim().length === 0 ||
        f68ClientName.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both an agency key and a client name before creating.",
        });
        return;
      }
      const built = buildF68CreatePayload({
        workspaceId: resolvedWorkspaceId,
        agencyKey: f68AgencyKey,
        clientName: f68ClientName,
        billingMode: f68BillingMode,
        seatTier: f68SeatTier,
        clientSeatLimit: f68ClientSeatLimit,
        sharedDomainPool: f68SharedDomainPool,
        consolidateUsageMetering: f68ConsolidateUsageMetering,
      });
      payload = built;
      displayLabel = built.agencyKey;
    } else if (activeTab.key === "r29-f69") {
      if (
        f69TemplateKey.trim().length === 0 ||
        f69TemplateTitle.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a template key and a template title before creating.",
        });
        return;
      }
      const built = buildF69CreatePayload({
        workspaceId: resolvedWorkspaceId,
        templateKey: f69TemplateKey,
        templateTitle: f69TemplateTitle,
        cardTheme: f69CardTheme,
        aspectRatio: f69AspectRatio,
        brandAccentHex: f69BrandAccentHex,
        cacheTtlSeconds: f69CacheTtlSeconds,
        includeDynamicMetrics: f69IncludeDynamicMetrics,
      });
      payload = built;
      displayLabel = built.templateKey;
    } else {
      if (f70ServerKey.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message: "Please enter a server key before creating.",
        });
        return;
      }
      const built = buildF70CreatePayload({
        workspaceId: resolvedWorkspaceId,
        serverKey: f70ServerKey,
        endpointScope: f70EndpointScope,
        authMode: f70AuthMode,
        allowedTools: f70AllowedTools,
        rateLimitRpm: f70RateLimitRpm,
        requireHumanApproval: f70RequireHumanApproval,
        dryRunOnly: f70DryRunOnly,
      });
      payload = built;
      displayLabel = built.serverKey;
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
      if (activeTab.key === "r29-f66") {
        setF66ImportKey("");
        setF66SourceDomain("");
      } else if (activeTab.key === "r29-f67") {
        setF67ListingSlug("");
        setF67ListingTitle("");
      } else if (activeTab.key === "r29-f68") {
        setF68AgencyKey("");
        setF68ClientName("");
      } else if (activeTab.key === "r29-f69") {
        setF69TemplateKey("");
        setF69TemplateTitle("");
      } else {
        setF70ServerKey("");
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
    f66BatchSize,
    f66CutoverVerified,
    f66ImportKey,
    f66MigrationMode,
    f66PreserveAnalyticsHistory,
    f66SourceDomain,
    f66SourcePlatform,
    f67AutoApproveVerified,
    f67Category,
    f67CommissionRateBps,
    f67GeoTargets,
    f67ListingSlug,
    f67ListingTitle,
    f67VisibilityMode,
    f68AgencyKey,
    f68BillingMode,
    f68ClientName,
    f68ClientSeatLimit,
    f68ConsolidateUsageMetering,
    f68SeatTier,
    f68SharedDomainPool,
    f69AspectRatio,
    f69BrandAccentHex,
    f69CacheTtlSeconds,
    f69CardTheme,
    f69IncludeDynamicMetrics,
    f69TemplateKey,
    f69TemplateTitle,
    f70AllowedTools,
    f70AuthMode,
    f70DryRunOnly,
    f70EndpointScope,
    f70RateLimitRpm,
    f70RequireHumanApproval,
    f70ServerKey,
    fetchRecords,
    resolvedWorkspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: MigrationEcosystemRecord) => {
      const nextStatus = getMigrationEcosystemNextToggleStatus(record.status);
      const patchPayload = buildMigrationEcosystemPatchPayload(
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
    async (record: MigrationEcosystemRecord) => {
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
        aria-label="Migration Ecosystem Modules"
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
          {activeTab.key === "r29-f66" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f66-import-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Import Key
                </label>
                <input
                  id="f66-import-key"
                  type="text"
                  value={f66ImportKey}
                  onChange={(e) => setF66ImportKey(e.target.value)}
                  placeholder="bitly-cutover-2026"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f66-source-domain"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Source Domain
                </label>
                <input
                  id="f66-source-domain"
                  type="text"
                  value={f66SourceDomain}
                  onChange={(e) => setF66SourceDomain(e.target.value)}
                  placeholder="go.example.com"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f66-source-platform"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Source Platform
                </label>
                <select
                  id="f66-source-platform"
                  value={f66SourcePlatform}
                  onChange={(e) =>
                    setF66SourcePlatform(e.target.value as F66SourcePlatform)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="bitly">bitly</option>
                  <option value="rebrandly">rebrandly</option>
                  <option value="dub">dub</option>
                  <option value="csv">csv</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f66-migration-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Migration Mode
                </label>
                <select
                  id="f66-migration-mode"
                  value={f66MigrationMode}
                  onChange={(e) =>
                    setF66MigrationMode(e.target.value as F66MigrationMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="zero_downtime_cutover">
                    zero_downtime_cutover
                  </option>
                  <option value="shadow_sync">shadow_sync</option>
                  <option value="backfill_only">backfill_only</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f66-batch-size"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Batch Size (1-50000)
                </label>
                <input
                  id="f66-batch-size"
                  type="number"
                  min={1}
                  max={50000}
                  step={1}
                  value={f66BatchSize}
                  onChange={(e) => setF66BatchSize(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f66-preserve-analytics"
                    type="checkbox"
                    checked={f66PreserveAnalyticsHistory}
                    onChange={(e) =>
                      setF66PreserveAnalyticsHistory(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Preserve Analytics History
                </label>
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f66-cutover-verified"
                    type="checkbox"
                    checked={f66CutoverVerified}
                    onChange={(e) => setF66CutoverVerified(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  DNS / Cutover Pre-Verified
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f67" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f67-listing-slug"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Listing Slug
                </label>
                <input
                  id="f67-listing-slug"
                  type="text"
                  value={f67ListingSlug}
                  onChange={(e) => setF67ListingSlug(e.target.value)}
                  placeholder="acme-partner-program"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f67-listing-title"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Listing Title
                </label>
                <input
                  id="f67-listing-title"
                  type="text"
                  value={f67ListingTitle}
                  onChange={(e) => setF67ListingTitle(e.target.value)}
                  placeholder="Acme SaaS Affiliate Program"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f67-category"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Category
                </label>
                <select
                  id="f67-category"
                  value={f67Category}
                  onChange={(e) =>
                    setF67Category(e.target.value as F67Category)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="saas">saas</option>
                  <option value="ecommerce">ecommerce</option>
                  <option value="creator_tools">creator_tools</option>
                  <option value="fintech">fintech</option>
                  <option value="b2b_services">b2b_services</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f67-visibility-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Visibility Mode
                </label>
                <select
                  id="f67-visibility-mode"
                  value={f67VisibilityMode}
                  onChange={(e) =>
                    setF67VisibilityMode(e.target.value as F67VisibilityMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="public_marketplace">public_marketplace</option>
                  <option value="vetted_partners">vetted_partners</option>
                  <option value="invite_only">invite_only</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f67-commission-bps"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Commission Rate (bps, 0-10000)
                </label>
                <input
                  id="f67-commission-bps"
                  type="number"
                  min={0}
                  max={10000}
                  step={50}
                  value={f67CommissionRateBps}
                  onChange={(e) => setF67CommissionRateBps(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f67-geo-targets"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Geo Targets (ISO-2, comma-separated)
                </label>
                <input
                  id="f67-geo-targets"
                  type="text"
                  value={f67GeoTargets}
                  onChange={(e) => setF67GeoTargets(e.target.value)}
                  placeholder="US,CA,GB"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm uppercase focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f67-auto-approve"
                    type="checkbox"
                    checked={f67AutoApproveVerified}
                    onChange={(e) =>
                      setF67AutoApproveVerified(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Auto-Approve Verified Partners
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f68" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f68-agency-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Agency Key
                </label>
                <input
                  id="f68-agency-key"
                  type="text"
                  value={f68AgencyKey}
                  onChange={(e) => setF68AgencyKey(e.target.value)}
                  placeholder="agency-northstar"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f68-client-name"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Client Name
                </label>
                <input
                  id="f68-client-name"
                  type="text"
                  value={f68ClientName}
                  onChange={(e) => setF68ClientName(e.target.value)}
                  placeholder="Northstar Retail"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f68-billing-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Billing Mode
                </label>
                <select
                  id="f68-billing-mode"
                  value={f68BillingMode}
                  onChange={(e) =>
                    setF68BillingMode(e.target.value as F68BillingMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="unified_invoice">unified_invoice</option>
                  <option value="client_passthrough">client_passthrough</option>
                  <option value="hybrid_split">hybrid_split</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f68-seat-tier"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Seat Tier
                </label>
                <select
                  id="f68-seat-tier"
                  value={f68SeatTier}
                  onChange={(e) =>
                    setF68SeatTier(e.target.value as F68SeatTier)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="starter">starter</option>
                  <option value="growth">growth</option>
                  <option value="enterprise">enterprise</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f68-seat-limit"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Client Seat Limit (1-1000)
                </label>
                <input
                  id="f68-seat-limit"
                  type="number"
                  min={1}
                  max={1000}
                  step={1}
                  value={f68ClientSeatLimit}
                  onChange={(e) => setF68ClientSeatLimit(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f68-domain-pool"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Shared Domain Pool (comma-separated)
                </label>
                <input
                  id="f68-domain-pool"
                  type="text"
                  value={f68SharedDomainPool}
                  onChange={(e) => setF68SharedDomainPool(e.target.value)}
                  placeholder="go.client1.com,links.client2.com"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f68-consolidate-metering"
                    type="checkbox"
                    checked={f68ConsolidateUsageMetering}
                    onChange={(e) =>
                      setF68ConsolidateUsageMetering(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Consolidate Usage Metering
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f69" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f69-template-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Template Key
                </label>
                <input
                  id="f69-template-key"
                  type="text"
                  value={f69TemplateKey}
                  onChange={(e) => setF69TemplateKey(e.target.value)}
                  placeholder="og-launch-card"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f69-template-title"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Template Title
                </label>
                <input
                  id="f69-template-title"
                  type="text"
                  value={f69TemplateTitle}
                  onChange={(e) => setF69TemplateTitle(e.target.value)}
                  placeholder="Product Launch Social Card"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f69-card-theme"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Card Theme
                </label>
                <select
                  id="f69-card-theme"
                  value={f69CardTheme}
                  onChange={(e) =>
                    setF69CardTheme(e.target.value as F69CardTheme)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="minimal_light">minimal_light</option>
                  <option value="midnight_dark">midnight_dark</option>
                  <option value="gradient_brand">gradient_brand</option>
                  <option value="editorial">editorial</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f69-aspect-ratio"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Aspect Ratio
                </label>
                <select
                  id="f69-aspect-ratio"
                  value={f69AspectRatio}
                  onChange={(e) =>
                    setF69AspectRatio(e.target.value as F69AspectRatio)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="1200x630">1200x630</option>
                  <option value="1600x900">1600x900</option>
                  <option value="1080x1080">1080x1080</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f69-accent-hex"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Brand Accent Hex
                </label>
                <input
                  id="f69-accent-hex"
                  type="text"
                  value={f69BrandAccentHex}
                  onChange={(e) => setF69BrandAccentHex(e.target.value)}
                  placeholder="#111827"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono uppercase focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f69-cache-ttl"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Cache TTL (seconds)
                </label>
                <input
                  id="f69-cache-ttl"
                  type="number"
                  min={60}
                  max={604800}
                  step={60}
                  value={f69CacheTtlSeconds}
                  onChange={(e) => setF69CacheTtlSeconds(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f69-dynamic-metrics"
                    type="checkbox"
                    checked={f69IncludeDynamicMetrics}
                    onChange={(e) =>
                      setF69IncludeDynamicMetrics(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Include Dynamic Click / Conversion Metrics
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f70" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f70-server-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Server Key
                </label>
                <input
                  id="f70-server-key"
                  type="text"
                  value={f70ServerKey}
                  onChange={(e) => setF70ServerKey(e.target.value)}
                  placeholder="mcp-ops-primary"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f70-endpoint-scope"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Endpoint Scope
                </label>
                <select
                  id="f70-endpoint-scope"
                  value={f70EndpointScope}
                  onChange={(e) =>
                    setF70EndpointScope(e.target.value as F70EndpointScope)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="links_read">links_read</option>
                  <option value="links_write">links_write</option>
                  <option value="attribution_read">attribution_read</option>
                  <option value="full_ops">full_ops</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f70-auth-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Auth Mode
                </label>
                <select
                  id="f70-auth-mode"
                  value={f70AuthMode}
                  onChange={(e) =>
                    setF70AuthMode(e.target.value as F70AuthMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="oauth_pkce">oauth_pkce</option>
                  <option value="scoped_api_key">scoped_api_key</option>
                  <option value="mtls">mtls</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f70-rate-limit"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Rate Limit (RPM, 10-10000)
                </label>
                <input
                  id="f70-rate-limit"
                  type="number"
                  min={10}
                  max={10000}
                  step={10}
                  value={f70RateLimitRpm}
                  onChange={(e) => setF70RateLimitRpm(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="f70-allowed-tools"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Allowed Tools (comma-separated)
                </label>
                <input
                  id="f70-allowed-tools"
                  type="text"
                  value={f70AllowedTools}
                  onChange={(e) => setF70AllowedTools(e.target.value)}
                  placeholder="list_links,get_attribution_report"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f70-human-approval"
                    type="checkbox"
                    checked={f70RequireHumanApproval}
                    onChange={(e) =>
                      setF70RequireHumanApproval(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Require Human Approval
                </label>
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f70-dry-run-only"
                    type="checkbox"
                    checked={f70DryRunOnly}
                    onChange={(e) => setF70DryRunOnly(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Dry-Run Only
                </label>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <label
                htmlFor="me-idempotency-key"
                className="mb-1 block text-xs font-medium text-neutral-600"
              >
                Optional Idempotency-Key
              </label>
              <input
                id="me-idempotency-key"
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
                  const nextStatus = getMigrationEcosystemNextToggleStatus(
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
