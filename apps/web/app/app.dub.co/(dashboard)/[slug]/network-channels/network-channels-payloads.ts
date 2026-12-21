export type Batch15FeatureKey =
  | "r29-f71"
  | "r29-f72"
  | "r29-f73"
  | "r29-f74"
  | "r29-f75";

export type F71ChannelType = "sms" | "whatsapp" | "rcs";

export type F71EncodingMode = "gsm7_safe" | "unicode_compact" | "ascii_only";

export type F72RankingMetric =
  | "revenue"
  | "conversions"
  | "qualified_clicks"
  | "referrals";

export type F72Cadence = "weekly" | "monthly" | "quarterly" | "all_time";

export type F73RuntimeProfile =
  | "docker_compose"
  | "kubernetes_helm"
  | "bare_metal_edge";

export type F73LicenseTier = "sovereign_pro" | "enterprise" | "airgapped";

export type F74AttributionModel = "first_touch" | "last_touch" | "split_tier";

export type F74PayoutSchedule = "net_15" | "net_30" | "monthly";

export type F75SignalSource =
  | "dark_social"
  | "competitor_referrer"
  | "direct_spike"
  | "hybrid";

export type F75ResolutionMode = "probabilistic" | "deterministic" | "hybrid_ml";

export const NETWORK_CHANNELS_ENDPOINTS: Readonly<
  Record<Batch15FeatureKey, string>
> = {
  "r29-f71":
    "/api/v2/bitlishortener/sms-whatsapp-compact-carrier-safe-shortening",
  "r29-f72":
    "/api/v2/bitlishortener/real-time-partner-leaderboard-gamified-bounties",
  "r29-f73":
    "/api/v2/bitlishortener/sovereign-self-hosted-edge-docker-enterprise-pack",
  "r29-f74":
    "/api/v2/bitlishortener/sub-affiliate-two-tier-partner-network-tracking",
  "r29-f75":
    "/api/v2/bitlishortener/automated-competitor-dark-social-attribution",
};

export interface F71CreateInput {
  workspaceId: string;
  channelKey: string;
  channelType: F71ChannelType | string;
  encodingMode: F71EncodingMode | string;
  shortDomain: string;
  maxUrlLength: number | string;
  stripTrackingParams: boolean;
  carrierPreflightEnabled: boolean;
}

export interface F71CreatePayload {
  workspaceId: string;
  channelKey: string;
  channelType: F71ChannelType;
  encodingMode: F71EncodingMode;
  shortDomain: string;
  maxUrlLength: number;
  stripTrackingParams: boolean;
  carrierPreflightEnabled: boolean;
}

export interface F72CreateInput {
  workspaceId: string;
  boardKey: string;
  boardTitle: string;
  rankingMetric: F72RankingMetric | string;
  cadence: F72Cadence | string;
  bountyPoolUsd: number | string;
  topTierCount: number | string;
  showLiveRanks: boolean;
}

export interface F72CreatePayload {
  workspaceId: string;
  boardKey: string;
  boardTitle: string;
  rankingMetric: F72RankingMetric;
  cadence: F72Cadence;
  bountyPoolUsd: number;
  topTierCount: number;
  showLiveRanks: boolean;
}

export interface F73CreateInput {
  workspaceId: string;
  deploymentKey: string;
  regionCode: string;
  runtimeProfile: F73RuntimeProfile | string;
  licenseTier: F73LicenseTier | string;
  replicaCount: number | string;
  enforceLocalResidency: boolean;
  telemetryOptOut: boolean;
}

export interface F73CreatePayload {
  workspaceId: string;
  deploymentKey: string;
  regionCode: string;
  runtimeProfile: F73RuntimeProfile;
  licenseTier: F73LicenseTier;
  replicaCount: number;
  enforceLocalResidency: boolean;
  telemetryOptOut: boolean;
}

export interface F74CreateInput {
  workspaceId: string;
  networkKey: string;
  parentPartnerId: string;
  attributionModel: F74AttributionModel | string;
  payoutSchedule: F74PayoutSchedule | string;
  tier1CommissionBps: number | string;
  tier2CommissionBps: number | string;
  allowNestedRecruitment: boolean;
}

export interface F74CreatePayload {
  workspaceId: string;
  networkKey: string;
  parentPartnerId: string;
  attributionModel: F74AttributionModel;
  payoutSchedule: F74PayoutSchedule;
  tier1CommissionBps: number;
  tier2CommissionBps: number;
  allowNestedRecruitment: boolean;
}

export interface F75CreateInput {
  workspaceId: string;
  ruleKey: string;
  ruleName: string;
  signalSource: F75SignalSource | string;
  resolutionMode: F75ResolutionMode | string;
  lookbackWindowHours: number | string;
  confidenceThresholdPct: number | string;
  autoTagConversions: boolean;
}

export interface F75CreatePayload {
  workspaceId: string;
  ruleKey: string;
  ruleName: string;
  signalSource: F75SignalSource;
  resolutionMode: F75ResolutionMode;
  lookbackWindowHours: number;
  confidenceThresholdPct: number;
  autoTagConversions: boolean;
}

export interface NetworkChannelsPatchPayload {
  id: string;
  expectedVersion: number;
  status: "active" | "paused";
  workspaceId?: string;
}

function safeTrim(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseBoundedInteger(
  value: number | string,
  fallback: number,
  minimum: number,
  maximum?: number,
): number {
  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  const rounded = Math.trunc(numeric);
  if (rounded < minimum) {
    return minimum;
  }
  if (maximum !== undefined && rounded > maximum) {
    return maximum;
  }
  return rounded;
}

function normalizeF71ChannelType(value: unknown): F71ChannelType {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "whatsapp" || normalized === "rcs") {
    return normalized;
  }
  return "sms";
}

function normalizeF71EncodingMode(value: unknown): F71EncodingMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "unicode_compact" || normalized === "ascii_only") {
    return normalized;
  }
  return "gsm7_safe";
}

function normalizeF72RankingMetric(value: unknown): F72RankingMetric {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "conversions" ||
    normalized === "qualified_clicks" ||
    normalized === "referrals"
  ) {
    return normalized;
  }
  return "revenue";
}

function normalizeF72Cadence(value: unknown): F72Cadence {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "weekly" ||
    normalized === "quarterly" ||
    normalized === "all_time"
  ) {
    return normalized;
  }
  return "monthly";
}

function normalizeF73RuntimeProfile(value: unknown): F73RuntimeProfile {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "kubernetes_helm" || normalized === "bare_metal_edge") {
    return normalized;
  }
  return "docker_compose";
}

function normalizeF73LicenseTier(value: unknown): F73LicenseTier {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "sovereign_pro" || normalized === "airgapped") {
    return normalized;
  }
  return "enterprise";
}

function normalizeF74AttributionModel(value: unknown): F74AttributionModel {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "first_touch" || normalized === "last_touch") {
    return normalized;
  }
  return "split_tier";
}

function normalizeF74PayoutSchedule(value: unknown): F74PayoutSchedule {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "net_15" || normalized === "monthly") {
    return normalized;
  }
  return "net_30";
}

function normalizeF75SignalSource(value: unknown): F75SignalSource {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "competitor_referrer" ||
    normalized === "direct_spike" ||
    normalized === "hybrid"
  ) {
    return normalized;
  }
  return "dark_social";
}

function normalizeF75ResolutionMode(value: unknown): F75ResolutionMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "deterministic" || normalized === "hybrid_ml") {
    return normalized;
  }
  return "probabilistic";
}

export function buildF71CreatePayload(input: F71CreateInput): F71CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    channelKey: safeTrim(input.channelKey),
    channelType: normalizeF71ChannelType(input.channelType),
    encodingMode: normalizeF71EncodingMode(input.encodingMode),
    shortDomain: safeTrim(input.shortDomain).toLowerCase(),
    maxUrlLength: parseBoundedInteger(input.maxUrlLength, 48, 16, 160),
    stripTrackingParams: Boolean(input.stripTrackingParams),
    carrierPreflightEnabled: Boolean(input.carrierPreflightEnabled),
  };
}

export function buildF72CreatePayload(input: F72CreateInput): F72CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    boardKey: safeTrim(input.boardKey),
    boardTitle: safeTrim(input.boardTitle),
    rankingMetric: normalizeF72RankingMetric(input.rankingMetric),
    cadence: normalizeF72Cadence(input.cadence),
    bountyPoolUsd: parseBoundedInteger(input.bountyPoolUsd, 5000, 0, 1000000),
    topTierCount: parseBoundedInteger(input.topTierCount, 10, 1, 100),
    showLiveRanks: Boolean(input.showLiveRanks),
  };
}

export function buildF73CreatePayload(input: F73CreateInput): F73CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    deploymentKey: safeTrim(input.deploymentKey),
    regionCode: safeTrim(input.regionCode).toLowerCase(),
    runtimeProfile: normalizeF73RuntimeProfile(input.runtimeProfile),
    licenseTier: normalizeF73LicenseTier(input.licenseTier),
    replicaCount: parseBoundedInteger(input.replicaCount, 3, 1, 100),
    enforceLocalResidency: Boolean(input.enforceLocalResidency),
    telemetryOptOut: Boolean(input.telemetryOptOut),
  };
}

export function buildF74CreatePayload(input: F74CreateInput): F74CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    networkKey: safeTrim(input.networkKey),
    parentPartnerId: safeTrim(input.parentPartnerId),
    attributionModel: normalizeF74AttributionModel(input.attributionModel),
    payoutSchedule: normalizeF74PayoutSchedule(input.payoutSchedule),
    tier1CommissionBps: parseBoundedInteger(
      input.tier1CommissionBps,
      2000,
      0,
      10000,
    ),
    tier2CommissionBps: parseBoundedInteger(
      input.tier2CommissionBps,
      500,
      0,
      10000,
    ),
    allowNestedRecruitment: Boolean(input.allowNestedRecruitment),
  };
}

export function buildF75CreatePayload(input: F75CreateInput): F75CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    ruleKey: safeTrim(input.ruleKey),
    ruleName: safeTrim(input.ruleName),
    signalSource: normalizeF75SignalSource(input.signalSource),
    resolutionMode: normalizeF75ResolutionMode(input.resolutionMode),
    lookbackWindowHours: parseBoundedInteger(
      input.lookbackWindowHours,
      72,
      1,
      720,
    ),
    confidenceThresholdPct: parseBoundedInteger(
      input.confidenceThresholdPct,
      75,
      1,
      100,
    ),
    autoTagConversions: Boolean(input.autoTagConversions),
  };
}

export function getNetworkChannelsNextToggleStatus(
  currentStatus: unknown,
): "active" | "paused" {
  const normalized = safeTrim(currentStatus).toLowerCase();
  const isCurrentlyActive =
    normalized === "active" ||
    normalized === "enabled" ||
    normalized === "running" ||
    normalized === "live" ||
    normalized === "deployed" ||
    normalized === "tracking" ||
    normalized === "published";

  return isCurrentlyActive ? "paused" : "active";
}

export function buildNetworkChannelsPatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): NetworkChannelsPatchPayload {
  const payload: NetworkChannelsPatchPayload = {
    id: safeTrim(id),
    expectedVersion,
    status,
  };
  const trimmedWorkspaceId = safeTrim(workspaceId);
  if (trimmedWorkspaceId.length > 0) {
    payload.workspaceId = trimmedWorkspaceId;
  }
  return payload;
}
