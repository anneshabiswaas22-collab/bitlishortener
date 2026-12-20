"use client";

import { useState, useEffect, useCallback } from "react";
import {
  NETWORK_CHANNELS_ENDPOINTS,
  buildF71CreatePayload,
  buildF72CreatePayload,
  buildF73CreatePayload,
  buildF74CreatePayload,
  buildF75CreatePayload,
  buildNetworkChannelsPatchPayload,
  getNetworkChannelsNextToggleStatus,
  type Batch15FeatureKey,
  type F71ChannelType,
  type F71EncodingMode,
  type F72Cadence,
  type F72RankingMetric,
  type F73LicenseTier,
  type F73RuntimeProfile,
  type F74AttributionModel,
  type F74PayoutSchedule,
  type F75ResolutionMode,
  type F75SignalSource,
} from "./network-channels-payloads";

export interface NetworkChannelsClientProps {
  workspaceSlug: string;
  workspaceId?: string;
}

type HealthState = "healthy" | "degraded" | "unknown";

interface NetworkChannelsTabConfig {
  key: Batch15FeatureKey;
  code: string;
  label: string;
  shortLabel: string;
  endpoint: string;
  description: string;
  emptySummary: string;
}

interface NetworkChannelsRecord {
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

const FEATURE_TABS: ReadonlyArray<NetworkChannelsTabConfig> = [
  {
    key: "r29-f71",
    code: "R29-F71",
    label: "SMS & WhatsApp Compact Carrier-Safe Shortening",
    shortLabel: "SMS/WhatsApp Safe",
    endpoint: NETWORK_CHANNELS_ENDPOINTS["r29-f71"],
    description:
      "Configure compact GSM-7 and carrier-safe short links for SMS, WhatsApp, and RCS delivery with preflight validation and parameter stripping.",
    emptySummary: "SMS & WhatsApp carrier-safe shortening profiles",
  },
  {
    key: "r29-f72",
    code: "R29-F72",
    label: "Real-Time Partner Leaderboard & Gamified Bounties",
    shortLabel: "Partner Leaderboard",
    endpoint: NETWORK_CHANNELS_ENDPOINTS["r29-f72"],
    description:
      "Run real-time partner leaderboards with ranked metrics, recurring cadences, bounty prize pools, and live rank visibility.",
    emptySummary: "real-time partner leaderboard and bounty boards",
  },
  {
    key: "r29-f73",
    code: "R29-F73",
    label: "Sovereign Self-Hosted Edge & Docker Enterprise Pack",
    shortLabel: "Sovereign Edge",
    endpoint: NETWORK_CHANNELS_ENDPOINTS["r29-f73"],
    description:
      "Manage sovereign self-hosted edge deployments across Docker Compose, Kubernetes Helm, and bare-metal profiles with data residency controls.",
    emptySummary: "sovereign self-hosted edge deployment packs",
  },
  {
    key: "r29-f74",
    code: "R29-F74",
    label: "Sub-Affiliate Two-Tier Partner Network Tracking",
    shortLabel: "Two-Tier Network",
    endpoint: NETWORK_CHANNELS_ENDPOINTS["r29-f74"],
    description:
      "Track two-tier sub-affiliate networks with parent partner attribution, split commission basis points, payout schedules, and nested recruitment rules.",
    emptySummary: "sub-affiliate two-tier partner network configs",
  },
  {
    key: "r29-f75",
    code: "R29-F75",
    label: "Automated Competitor & Dark Social Attribution",
    shortLabel: "Dark Social Attr.",
    endpoint: NETWORK_CHANNELS_ENDPOINTS["r29-f75"],
    description:
      "Detect and attribute dark social and competitor-referrer traffic using probabilistic, deterministic, or hybrid ML resolution windows.",
    emptySummary: "automated competitor and dark social attribution rules",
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

function normalizeRecord(raw: unknown, index: number): NetworkChannelsRecord {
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
      "channelId",
      "boardId",
      "deploymentId",
      "networkId",
      "ruleId",
      "recordId",
    ],
    "record-" + String(index + 1),
  );
  const name = readString(
    raw,
    [
      "channelKey",
      "boardKey",
      "boardTitle",
      "deploymentKey",
      "networkKey",
      "ruleKey",
      "ruleName",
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
      "channelType",
      "encodingMode",
      "shortDomain",
      "rankingMetric",
      "cadence",
      "runtimeProfile",
      "licenseTier",
      "regionCode",
      "attributionModel",
      "payoutSchedule",
      "signalSource",
      "resolutionMode",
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
  records: NetworkChannelsRecord[];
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
    "channels",
    "boards",
    "leaderboards",
    "deployments",
    "networks",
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
        "Authentication required (401). Please sign in to manage network channel resources.",
    };
  }
  if (status === 403) {
    return {
      status,
      code: serverCode,
      message:
        serverMessage ||
        "Access denied (403). Your workspace role does not permit this network channels operation.",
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
        "Service temporarily degraded or unavailable (503). Network channels is running in fallback mode.",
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

export function NetworkChannelsClient({
  workspaceSlug,
  workspaceId,
}: NetworkChannelsClientProps) {
  const resolvedWorkspaceId = workspaceId ?? workspaceSlug;

  const [activeKey, setActiveKey] = useState<Batch15FeatureKey>("r29-f71");
  const [records, setRecords] = useState<NetworkChannelsRecord[]>([]);
  const [health, setHealth] = useState<HealthState>("unknown");
  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [creating, setCreating] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<HttpErrorState | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [customIdempotencyKey, setCustomIdempotencyKey] = useState<string>("");

  // F71: SMS & WhatsApp Compact Carrier-Safe Shortening
  const [f71ChannelKey, setF71ChannelKey] = useState<string>("");
  const [f71ShortDomain, setF71ShortDomain] = useState<string>("");
  const [f71ChannelType, setF71ChannelType] = useState<F71ChannelType>("sms");
  const [f71EncodingMode, setF71EncodingMode] =
    useState<F71EncodingMode>("gsm7_safe");
  const [f71MaxUrlLength, setF71MaxUrlLength] = useState<string>("48");
  const [f71StripTrackingParams, setF71StripTrackingParams] =
    useState<boolean>(true);
  const [f71CarrierPreflightEnabled, setF71CarrierPreflightEnabled] =
    useState<boolean>(true);

  // F72: Real-Time Partner Leaderboard & Gamified Bounties
  const [f72BoardKey, setF72BoardKey] = useState<string>("");
  const [f72BoardTitle, setF72BoardTitle] = useState<string>("");
  const [f72RankingMetric, setF72RankingMetric] =
    useState<F72RankingMetric>("revenue");
  const [f72Cadence, setF72Cadence] = useState<F72Cadence>("monthly");
  const [f72BountyPoolUsd, setF72BountyPoolUsd] = useState<string>("5000");
  const [f72TopTierCount, setF72TopTierCount] = useState<string>("10");
  const [f72ShowLiveRanks, setF72ShowLiveRanks] = useState<boolean>(true);

  // F73: Sovereign Self-Hosted Edge & Docker Enterprise Pack
  const [f73DeploymentKey, setF73DeploymentKey] = useState<string>("");
  const [f73RegionCode, setF73RegionCode] = useState<string>("");
  const [f73RuntimeProfile, setF73RuntimeProfile] =
    useState<F73RuntimeProfile>("docker_compose");
  const [f73LicenseTier, setF73LicenseTier] =
    useState<F73LicenseTier>("enterprise");
  const [f73ReplicaCount, setF73ReplicaCount] = useState<string>("3");
  const [f73EnforceLocalResidency, setF73EnforceLocalResidency] =
    useState<boolean>(true);
  const [f73TelemetryOptOut, setF73TelemetryOptOut] = useState<boolean>(true);

  // F74: Sub-Affiliate Two-Tier Partner Network Tracking
  const [f74NetworkKey, setF74NetworkKey] = useState<string>("");
  const [f74ParentPartnerId, setF74ParentPartnerId] = useState<string>("");
  const [f74AttributionModel, setF74AttributionModel] =
    useState<F74AttributionModel>("split_tier");
  const [f74PayoutSchedule, setF74PayoutSchedule] =
    useState<F74PayoutSchedule>("net_30");
  const [f74Tier1CommissionBps, setF74Tier1CommissionBps] =
    useState<string>("2000");
  const [f74Tier2CommissionBps, setF74Tier2CommissionBps] =
    useState<string>("500");
  const [f74AllowNestedRecruitment, setF74AllowNestedRecruitment] =
    useState<boolean>(false);

  // F75: Automated Competitor & Dark Social Attribution
  const [f75RuleKey, setF75RuleKey] = useState<string>("");
  const [f75RuleName, setF75RuleName] = useState<string>("");
  const [f75SignalSource, setF75SignalSource] =
    useState<F75SignalSource>("dark_social");
  const [f75ResolutionMode, setF75ResolutionMode] =
    useState<F75ResolutionMode>("probabilistic");
  const [f75LookbackWindowHours, setF75LookbackWindowHours] =
    useState<string>("72");
  const [f75ConfidenceThresholdPct, setF75ConfidenceThresholdPct] =
    useState<string>("75");
  const [f75AutoTagConversions, setF75AutoTagConversions] =
    useState<boolean>(true);

  let activeTab: NetworkChannelsTabConfig = FEATURE_TABS[0];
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

    if (activeTab.key === "r29-f71") {
      if (
        f71ChannelKey.trim().length === 0 ||
        f71ShortDomain.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a channel key and a short domain before creating.",
        });
        return;
      }
      const built = buildF71CreatePayload({
        workspaceId: resolvedWorkspaceId,
        channelKey: f71ChannelKey,
        channelType: f71ChannelType,
        encodingMode: f71EncodingMode,
        shortDomain: f71ShortDomain,
        maxUrlLength: f71MaxUrlLength,
        stripTrackingParams: f71StripTrackingParams,
        carrierPreflightEnabled: f71CarrierPreflightEnabled,
      });
      payload = built;
      displayLabel = built.channelKey;
    } else if (activeTab.key === "r29-f72") {
      if (
        f72BoardKey.trim().length === 0 ||
        f72BoardTitle.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a board key and a board title before creating.",
        });
        return;
      }
      const built = buildF72CreatePayload({
        workspaceId: resolvedWorkspaceId,
        boardKey: f72BoardKey,
        boardTitle: f72BoardTitle,
        rankingMetric: f72RankingMetric,
        cadence: f72Cadence,
        bountyPoolUsd: f72BountyPoolUsd,
        topTierCount: f72TopTierCount,
        showLiveRanks: f72ShowLiveRanks,
      });
      payload = built;
      displayLabel = built.boardKey;
    } else if (activeTab.key === "r29-f73") {
      if (
        f73DeploymentKey.trim().length === 0 ||
        f73RegionCode.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a deployment key and a region code before creating.",
        });
        return;
      }
      const built = buildF73CreatePayload({
        workspaceId: resolvedWorkspaceId,
        deploymentKey: f73DeploymentKey,
        regionCode: f73RegionCode,
        runtimeProfile: f73RuntimeProfile,
        licenseTier: f73LicenseTier,
        replicaCount: f73ReplicaCount,
        enforceLocalResidency: f73EnforceLocalResidency,
        telemetryOptOut: f73TelemetryOptOut,
      });
      payload = built;
      displayLabel = built.deploymentKey;
    } else if (activeTab.key === "r29-f74") {
      if (
        f74NetworkKey.trim().length === 0 ||
        f74ParentPartnerId.trim().length === 0
      ) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a network key and a parent partner ID before creating.",
        });
        return;
      }
      const built = buildF74CreatePayload({
        workspaceId: resolvedWorkspaceId,
        networkKey: f74NetworkKey,
        parentPartnerId: f74ParentPartnerId,
        attributionModel: f74AttributionModel,
        payoutSchedule: f74PayoutSchedule,
        tier1CommissionBps: f74Tier1CommissionBps,
        tier2CommissionBps: f74Tier2CommissionBps,
        allowNestedRecruitment: f74AllowNestedRecruitment,
      });
      payload = built;
      displayLabel = built.networkKey;
    } else {
      if (f75RuleKey.trim().length === 0 || f75RuleName.trim().length === 0) {
        setErrorState({
          status: null,
          code: "VALIDATION_ERROR",
          message:
            "Please enter both a rule key and a rule name before creating.",
        });
        return;
      }
      const built = buildF75CreatePayload({
        workspaceId: resolvedWorkspaceId,
        ruleKey: f75RuleKey,
        ruleName: f75RuleName,
        signalSource: f75SignalSource,
        resolutionMode: f75ResolutionMode,
        lookbackWindowHours: f75LookbackWindowHours,
        confidenceThresholdPct: f75ConfidenceThresholdPct,
        autoTagConversions: f75AutoTagConversions,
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
      if (activeTab.key === "r29-f71") {
        setF71ChannelKey("");
        setF71ShortDomain("");
      } else if (activeTab.key === "r29-f72") {
        setF72BoardKey("");
        setF72BoardTitle("");
      } else if (activeTab.key === "r29-f73") {
        setF73DeploymentKey("");
        setF73RegionCode("");
      } else if (activeTab.key === "r29-f74") {
        setF74NetworkKey("");
        setF74ParentPartnerId("");
      } else {
        setF75RuleKey("");
        setF75RuleName("");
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
    f71CarrierPreflightEnabled,
    f71ChannelKey,
    f71ChannelType,
    f71EncodingMode,
    f71MaxUrlLength,
    f71ShortDomain,
    f71StripTrackingParams,
    f72BoardKey,
    f72BoardTitle,
    f72BountyPoolUsd,
    f72Cadence,
    f72RankingMetric,
    f72ShowLiveRanks,
    f72TopTierCount,
    f73DeploymentKey,
    f73EnforceLocalResidency,
    f73LicenseTier,
    f73RegionCode,
    f73ReplicaCount,
    f73RuntimeProfile,
    f73TelemetryOptOut,
    f74AllowNestedRecruitment,
    f74AttributionModel,
    f74NetworkKey,
    f74ParentPartnerId,
    f74PayoutSchedule,
    f74Tier1CommissionBps,
    f74Tier2CommissionBps,
    f75AutoTagConversions,
    f75ConfidenceThresholdPct,
    f75LookbackWindowHours,
    f75ResolutionMode,
    f75RuleKey,
    f75RuleName,
    f75SignalSource,
    fetchRecords,
    resolvedWorkspaceId,
  ]);

  const handleToggleStatus = useCallback(
    async (record: NetworkChannelsRecord) => {
      const nextStatus = getNetworkChannelsNextToggleStatus(record.status);
      const patchPayload = buildNetworkChannelsPatchPayload(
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
    async (record: NetworkChannelsRecord) => {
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
        aria-label="Network Channels Modules"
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
          {activeTab.key === "r29-f71" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f71-channel-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Channel Key
                </label>
                <input
                  id="f71-channel-key"
                  type="text"
                  value={f71ChannelKey}
                  onChange={(e) => setF71ChannelKey(e.target.value)}
                  placeholder="sms-us-promo"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f71-short-domain"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Short Domain
                </label>
                <input
                  id="f71-short-domain"
                  type="text"
                  value={f71ShortDomain}
                  onChange={(e) => setF71ShortDomain(e.target.value)}
                  placeholder="sms.example.com"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f71-channel-type"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Channel Type
                </label>
                <select
                  id="f71-channel-type"
                  value={f71ChannelType}
                  onChange={(e) =>
                    setF71ChannelType(e.target.value as F71ChannelType)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="sms">sms</option>
                  <option value="whatsapp">whatsapp</option>
                  <option value="rcs">rcs</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f71-encoding-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Encoding Mode
                </label>
                <select
                  id="f71-encoding-mode"
                  value={f71EncodingMode}
                  onChange={(e) =>
                    setF71EncodingMode(e.target.value as F71EncodingMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="gsm7_safe">gsm7_safe</option>
                  <option value="unicode_compact">unicode_compact</option>
                  <option value="ascii_only">ascii_only</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f71-max-url-length"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Max URL Length (16-160)
                </label>
                <input
                  id="f71-max-url-length"
                  type="number"
                  min={16}
                  max={160}
                  step={1}
                  value={f71MaxUrlLength}
                  onChange={(e) => setF71MaxUrlLength(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f71-strip-tracking"
                    type="checkbox"
                    checked={f71StripTrackingParams}
                    onChange={(e) =>
                      setF71StripTrackingParams(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Strip Tracking Params
                </label>
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f71-carrier-preflight"
                    type="checkbox"
                    checked={f71CarrierPreflightEnabled}
                    onChange={(e) =>
                      setF71CarrierPreflightEnabled(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Carrier Preflight Check Enabled
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f72" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f72-board-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Board Key
                </label>
                <input
                  id="f72-board-key"
                  type="text"
                  value={f72BoardKey}
                  onChange={(e) => setF72BoardKey(e.target.value)}
                  placeholder="q4-partner-bounty"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f72-board-title"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Board Title
                </label>
                <input
                  id="f72-board-title"
                  type="text"
                  value={f72BoardTitle}
                  onChange={(e) => setF72BoardTitle(e.target.value)}
                  placeholder="Q4 Revenue Sprint Leaderboard"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f72-ranking-metric"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Ranking Metric
                </label>
                <select
                  id="f72-ranking-metric"
                  value={f72RankingMetric}
                  onChange={(e) =>
                    setF72RankingMetric(e.target.value as F72RankingMetric)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="revenue">revenue</option>
                  <option value="conversions">conversions</option>
                  <option value="qualified_clicks">qualified_clicks</option>
                  <option value="referrals">referrals</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f72-cadence"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Cadence
                </label>
                <select
                  id="f72-cadence"
                  value={f72Cadence}
                  onChange={(e) => setF72Cadence(e.target.value as F72Cadence)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="weekly">weekly</option>
                  <option value="monthly">monthly</option>
                  <option value="quarterly">quarterly</option>
                  <option value="all_time">all_time</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f72-bounty-pool"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Bounty Pool (USD)
                </label>
                <input
                  id="f72-bounty-pool"
                  type="number"
                  min={0}
                  max={1000000}
                  step={100}
                  value={f72BountyPoolUsd}
                  onChange={(e) => setF72BountyPoolUsd(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f72-top-tier-count"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Top Tier Count (1-100)
                </label>
                <input
                  id="f72-top-tier-count"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={f72TopTierCount}
                  onChange={(e) => setF72TopTierCount(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f72-show-live-ranks"
                    type="checkbox"
                    checked={f72ShowLiveRanks}
                    onChange={(e) => setF72ShowLiveRanks(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Show Live Ranks to Partners
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f73" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f73-deployment-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Deployment Key
                </label>
                <input
                  id="f73-deployment-key"
                  type="text"
                  value={f73DeploymentKey}
                  onChange={(e) => setF73DeploymentKey(e.target.value)}
                  placeholder="eu-sovereign-edge-01"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f73-region-code"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Region Code
                </label>
                <input
                  id="f73-region-code"
                  type="text"
                  value={f73RegionCode}
                  onChange={(e) => setF73RegionCode(e.target.value)}
                  placeholder="eu-central-1"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f73-runtime-profile"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Runtime Profile
                </label>
                <select
                  id="f73-runtime-profile"
                  value={f73RuntimeProfile}
                  onChange={(e) =>
                    setF73RuntimeProfile(e.target.value as F73RuntimeProfile)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="docker_compose">docker_compose</option>
                  <option value="kubernetes_helm">kubernetes_helm</option>
                  <option value="bare_metal_edge">bare_metal_edge</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f73-license-tier"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  License Tier
                </label>
                <select
                  id="f73-license-tier"
                  value={f73LicenseTier}
                  onChange={(e) =>
                    setF73LicenseTier(e.target.value as F73LicenseTier)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="sovereign_pro">sovereign_pro</option>
                  <option value="enterprise">enterprise</option>
                  <option value="airgapped">airgapped</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f73-replica-count"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Replica Count (1-100)
                </label>
                <input
                  id="f73-replica-count"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={f73ReplicaCount}
                  onChange={(e) => setF73ReplicaCount(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f73-local-residency"
                    type="checkbox"
                    checked={f73EnforceLocalResidency}
                    onChange={(e) =>
                      setF73EnforceLocalResidency(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Enforce Local Residency
                </label>
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f73-telemetry-opt-out"
                    type="checkbox"
                    checked={f73TelemetryOptOut}
                    onChange={(e) => setF73TelemetryOptOut(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Telemetry Opt-Out (Zero External Egress)
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f74" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f74-network-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Network Key
                </label>
                <input
                  id="f74-network-key"
                  type="text"
                  value={f74NetworkKey}
                  onChange={(e) => setF74NetworkKey(e.target.value)}
                  placeholder="partner-tier2-emea"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f74-parent-partner"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Parent Partner ID
                </label>
                <input
                  id="f74-parent-partner"
                  type="text"
                  value={f74ParentPartnerId}
                  onChange={(e) => setF74ParentPartnerId(e.target.value)}
                  placeholder="prt_01HQ..."
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-mono focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f74-attribution-model"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Attribution Model
                </label>
                <select
                  id="f74-attribution-model"
                  value={f74AttributionModel}
                  onChange={(e) =>
                    setF74AttributionModel(
                      e.target.value as F74AttributionModel,
                    )
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="split_tier">split_tier</option>
                  <option value="first_touch">first_touch</option>
                  <option value="last_touch">last_touch</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f74-payout-schedule"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Payout Schedule
                </label>
                <select
                  id="f74-payout-schedule"
                  value={f74PayoutSchedule}
                  onChange={(e) =>
                    setF74PayoutSchedule(e.target.value as F74PayoutSchedule)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="net_15">net_15</option>
                  <option value="net_30">net_30</option>
                  <option value="monthly">monthly</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f74-tier1-bps"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Tier 1 Commission (bps)
                </label>
                <input
                  id="f74-tier1-bps"
                  type="number"
                  min={0}
                  max={10000}
                  step={50}
                  value={f74Tier1CommissionBps}
                  onChange={(e) => setF74Tier1CommissionBps(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f74-tier2-bps"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Tier 2 Commission (bps)
                </label>
                <input
                  id="f74-tier2-bps"
                  type="number"
                  min={0}
                  max={10000}
                  step={50}
                  value={f74Tier2CommissionBps}
                  onChange={(e) => setF74Tier2CommissionBps(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f74-nested-recruitment"
                    type="checkbox"
                    checked={f74AllowNestedRecruitment}
                    onChange={(e) =>
                      setF74AllowNestedRecruitment(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Allow Nested Sub-Affiliate Recruitment
                </label>
              </div>
            </div>
          )}

          {activeTab.key === "r29-f75" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="f75-rule-key"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Rule Key
                </label>
                <input
                  id="f75-rule-key"
                  type="text"
                  value={f75RuleKey}
                  onChange={(e) => setF75RuleKey(e.target.value)}
                  placeholder="dark-social-slack-v1"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f75-rule-name"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Rule Name
                </label>
                <input
                  id="f75-rule-name"
                  type="text"
                  value={f75RuleName}
                  onChange={(e) => setF75RuleName(e.target.value)}
                  placeholder="Dark Social Direct Spike Attribution"
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f75-signal-source"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Signal Source
                </label>
                <select
                  id="f75-signal-source"
                  value={f75SignalSource}
                  onChange={(e) =>
                    setF75SignalSource(e.target.value as F75SignalSource)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="dark_social">dark_social</option>
                  <option value="competitor_referrer">
                    competitor_referrer
                  </option>
                  <option value="direct_spike">direct_spike</option>
                  <option value="hybrid">hybrid</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f75-resolution-mode"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Resolution Mode
                </label>
                <select
                  id="f75-resolution-mode"
                  value={f75ResolutionMode}
                  onChange={(e) =>
                    setF75ResolutionMode(e.target.value as F75ResolutionMode)
                  }
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                >
                  <option value="probabilistic">probabilistic</option>
                  <option value="deterministic">deterministic</option>
                  <option value="hybrid_ml">hybrid_ml</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="f75-lookback-hours"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Lookback Window (Hours, 1-720)
                </label>
                <input
                  id="f75-lookback-hours"
                  type="number"
                  min={1}
                  max={720}
                  step={1}
                  value={f75LookbackWindowHours}
                  onChange={(e) => setF75LookbackWindowHours(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="f75-confidence-pct"
                  className="mb-1 block text-xs font-medium text-neutral-700"
                >
                  Confidence Threshold (%, 1-100)
                </label>
                <input
                  id="f75-confidence-pct"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={f75ConfidenceThresholdPct}
                  onChange={(e) => setF75ConfidenceThresholdPct(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none"
                />
              </div>
              <div className="flex items-center pt-5 sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
                  <input
                    id="f75-auto-tag"
                    type="checkbox"
                    checked={f75AutoTagConversions}
                    onChange={(e) => setF75AutoTagConversions(e.target.checked)}
                    className="h-4 w-4 rounded border-neutral-300 text-neutral-900 focus:ring-neutral-900"
                  />
                  Auto-Tag Attributed Conversions
                </label>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full sm:max-w-sm">
              <label
                htmlFor="nc-idempotency-key"
                className="mb-1 block text-xs font-medium text-neutral-600"
              >
                Optional Idempotency-Key
              </label>
              <input
                id="nc-idempotency-key"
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
                  const nextStatus = getNetworkChannelsNextToggleStatus(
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
