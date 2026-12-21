export type Batch16FeatureKey =
  | "r29-f76"
  | "r29-f77"
  | "r29-f78"
  | "r29-f79"
  | "r29-f80";

export type F76ModelProfile =
  | "churn_survival"
  | "expansion_propensity"
  | "hybrid_ltv";

export type F76ScoringCadence = "daily" | "weekly" | "real_time";

export type F77MeteringTier = "starter" | "growth" | "enterprise" | "dedicated";

export type F77OveragePolicy = "hard_cap" | "soft_throttle" | "pay_as_you_go";

export type F78LedgerMode =
  | "double_entry"
  | "immutable_append"
  | "shadow_audit";

export type F78ReconciliationSchedule =
  | "hourly"
  | "daily"
  | "weekly"
  | "monthly_close";

export type F79ModelFamily =
  | "malicious_link_guard"
  | "conversion_attribution_ml"
  | "partner_fraud_classifier";

export type F79DeploymentMode =
  | "self_hosted_gpu"
  | "quantized_edge"
  | "isolated_sandbox";

export type F80ExecutionMode = "dry_run" | "confirm_required" | "autonomous";

export type F80ApprovalPolicy = "none" | "manager_review" | "dual_custody";

export const AI_RECONCILIATION_ENDPOINTS: Readonly<
  Record<Batch16FeatureKey, string>
> = {
  "r29-f76":
    "/api/v2/bitlishortener/predictive-partner-churn-high-potential-scorer",
  "r29-f77": "/api/v2/bitlishortener/high-volume-metered-link-attribution-api",
  "r29-f78":
    "/api/v2/bitlishortener/automated-commission-reconciliation-audit-ledger",
  "r29-f79":
    "/api/v2/bitlishortener/open-weight-ai-model-research-malicious-link-guard-conversion-attribution-ml-partner-fraud",
  "r29-f80": "/api/v2/bitlishortener/autonomous-natural-language-ai-execution",
};

export interface F76CreateInput {
  workspaceId: string;
  scorerKey: string;
  scorerName: string;
  modelProfile: F76ModelProfile | string;
  scoringCadence: F76ScoringCadence | string;
  churnRiskThresholdPct: number | string;
  lookbackDays: number | string;
  autoFlagHighPotential: boolean;
}

export interface F76CreatePayload {
  workspaceId: string;
  scorerKey: string;
  scorerName: string;
  modelProfile: F76ModelProfile;
  scoringCadence: F76ScoringCadence;
  churnRiskThresholdPct: number;
  lookbackDays: number;
  autoFlagHighPotential: boolean;
}

export interface F77CreateInput {
  workspaceId: string;
  apiPlanKey: string;
  apiPlanName: string;
  meteringTier: F77MeteringTier | string;
  overagePolicy: F77OveragePolicy | string;
  monthlyQuotaEvents: number | string;
  rateLimitPerSecond: number | string;
  emitUsageWebhooks: boolean;
}

export interface F77CreatePayload {
  workspaceId: string;
  apiPlanKey: string;
  apiPlanName: string;
  meteringTier: F77MeteringTier;
  overagePolicy: F77OveragePolicy;
  monthlyQuotaEvents: number;
  rateLimitPerSecond: number;
  emitUsageWebhooks: boolean;
}

export interface F78CreateInput {
  workspaceId: string;
  ledgerKey: string;
  ledgerName: string;
  ledgerMode: F78LedgerMode | string;
  reconciliationSchedule: F78ReconciliationSchedule | string;
  toleranceCents: number | string;
  retentionDays: number | string;
  autoFreezeDiscrepancies: boolean;
}

export interface F78CreatePayload {
  workspaceId: string;
  ledgerKey: string;
  ledgerName: string;
  ledgerMode: F78LedgerMode;
  reconciliationSchedule: F78ReconciliationSchedule;
  toleranceCents: number;
  retentionDays: number;
  autoFreezeDiscrepancies: boolean;
}

export interface F79CreateInput {
  workspaceId: string;
  modelKey: string;
  modelVersion: string;
  modelFamily: F79ModelFamily | string;
  deploymentMode: F79DeploymentMode | string;
  confidenceThresholdPct: number | string;
  maxLatencyMs: number | string;
  shadowModeEnabled: boolean;
}

export interface F79CreatePayload {
  workspaceId: string;
  modelKey: string;
  modelVersion: string;
  modelFamily: F79ModelFamily;
  deploymentMode: F79DeploymentMode;
  confidenceThresholdPct: number;
  maxLatencyMs: number;
  shadowModeEnabled: boolean;
}

export interface F80CreateInput {
  workspaceId: string;
  agentKey: string;
  agentName: string;
  executionMode: F80ExecutionMode | string;
  approvalPolicy: F80ApprovalPolicy | string;
  maxActionsPerRun: number | string;
  dailyBudgetUsd: number | string;
  requireAuditTrail: boolean;
}

export interface F80CreatePayload {
  workspaceId: string;
  agentKey: string;
  agentName: string;
  executionMode: F80ExecutionMode;
  approvalPolicy: F80ApprovalPolicy;
  maxActionsPerRun: number;
  dailyBudgetUsd: number;
  requireAuditTrail: boolean;
}

export interface AiReconciliationPatchPayload {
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

function normalizeF76ModelProfile(value: unknown): F76ModelProfile {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "expansion_propensity" || normalized === "hybrid_ltv") {
    return normalized;
  }
  return "churn_survival";
}

function normalizeF76ScoringCadence(value: unknown): F76ScoringCadence {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "weekly" || normalized === "real_time") {
    return normalized;
  }
  return "daily";
}

function normalizeF77MeteringTier(value: unknown): F77MeteringTier {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "starter" ||
    normalized === "enterprise" ||
    normalized === "dedicated"
  ) {
    return normalized;
  }
  return "growth";
}

function normalizeF77OveragePolicy(value: unknown): F77OveragePolicy {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "hard_cap" || normalized === "soft_throttle") {
    return normalized;
  }
  return "pay_as_you_go";
}

function normalizeF78LedgerMode(value: unknown): F78LedgerMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "immutable_append" || normalized === "shadow_audit") {
    return normalized;
  }
  return "double_entry";
}

function normalizeF78ReconciliationSchedule(
  value: unknown,
): F78ReconciliationSchedule {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "hourly" ||
    normalized === "weekly" ||
    normalized === "monthly_close"
  ) {
    return normalized;
  }
  return "daily";
}

function normalizeF79ModelFamily(value: unknown): F79ModelFamily {
  const normalized = safeTrim(value).toLowerCase();
  if (
    normalized === "conversion_attribution_ml" ||
    normalized === "partner_fraud_classifier"
  ) {
    return normalized;
  }
  return "malicious_link_guard";
}

function normalizeF79DeploymentMode(value: unknown): F79DeploymentMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "quantized_edge" || normalized === "isolated_sandbox") {
    return normalized;
  }
  return "self_hosted_gpu";
}

function normalizeF80ExecutionMode(value: unknown): F80ExecutionMode {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "dry_run" || normalized === "autonomous") {
    return normalized;
  }
  return "confirm_required";
}

function normalizeF80ApprovalPolicy(value: unknown): F80ApprovalPolicy {
  const normalized = safeTrim(value).toLowerCase();
  if (normalized === "none" || normalized === "dual_custody") {
    return normalized;
  }
  return "manager_review";
}

export function buildF76CreatePayload(input: F76CreateInput): F76CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    scorerKey: safeTrim(input.scorerKey),
    scorerName: safeTrim(input.scorerName),
    modelProfile: normalizeF76ModelProfile(input.modelProfile),
    scoringCadence: normalizeF76ScoringCadence(input.scoringCadence),
    churnRiskThresholdPct: parseBoundedInteger(
      input.churnRiskThresholdPct,
      65,
      1,
      100,
    ),
    lookbackDays: parseBoundedInteger(input.lookbackDays, 90, 7, 730),
    autoFlagHighPotential: Boolean(input.autoFlagHighPotential),
  };
}

export function buildF77CreatePayload(input: F77CreateInput): F77CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    apiPlanKey: safeTrim(input.apiPlanKey),
    apiPlanName: safeTrim(input.apiPlanName),
    meteringTier: normalizeF77MeteringTier(input.meteringTier),
    overagePolicy: normalizeF77OveragePolicy(input.overagePolicy),
    monthlyQuotaEvents: parseBoundedInteger(
      input.monthlyQuotaEvents,
      1000000,
      1000,
      1000000000,
    ),
    rateLimitPerSecond: parseBoundedInteger(
      input.rateLimitPerSecond,
      500,
      1,
      100000,
    ),
    emitUsageWebhooks: Boolean(input.emitUsageWebhooks),
  };
}

export function buildF78CreatePayload(input: F78CreateInput): F78CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    ledgerKey: safeTrim(input.ledgerKey),
    ledgerName: safeTrim(input.ledgerName),
    ledgerMode: normalizeF78LedgerMode(input.ledgerMode),
    reconciliationSchedule: normalizeF78ReconciliationSchedule(
      input.reconciliationSchedule,
    ),
    toleranceCents: parseBoundedInteger(input.toleranceCents, 5, 0, 100000),
    retentionDays: parseBoundedInteger(input.retentionDays, 2555, 30, 3650),
    autoFreezeDiscrepancies: Boolean(input.autoFreezeDiscrepancies),
  };
}

export function buildF79CreatePayload(input: F79CreateInput): F79CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    modelKey: safeTrim(input.modelKey),
    modelVersion: safeTrim(input.modelVersion),
    modelFamily: normalizeF79ModelFamily(input.modelFamily),
    deploymentMode: normalizeF79DeploymentMode(input.deploymentMode),
    confidenceThresholdPct: parseBoundedInteger(
      input.confidenceThresholdPct,
      85,
      1,
      100,
    ),
    maxLatencyMs: parseBoundedInteger(input.maxLatencyMs, 50, 5, 5000),
    shadowModeEnabled: Boolean(input.shadowModeEnabled),
  };
}

export function buildF80CreatePayload(input: F80CreateInput): F80CreatePayload {
  return {
    workspaceId: safeTrim(input.workspaceId),
    agentKey: safeTrim(input.agentKey),
    agentName: safeTrim(input.agentName),
    executionMode: normalizeF80ExecutionMode(input.executionMode),
    approvalPolicy: normalizeF80ApprovalPolicy(input.approvalPolicy),
    maxActionsPerRun: parseBoundedInteger(input.maxActionsPerRun, 10, 1, 100),
    dailyBudgetUsd: parseBoundedInteger(input.dailyBudgetUsd, 250, 0, 100000),
    requireAuditTrail: Boolean(input.requireAuditTrail),
  };
}

export function getAiReconciliationNextToggleStatus(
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

export function buildAiReconciliationPatchPayload(
  id: string,
  expectedVersion: number,
  status: "active" | "paused",
  workspaceId?: string,
): AiReconciliationPatchPayload {
  const payload: AiReconciliationPatchPayload = {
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
