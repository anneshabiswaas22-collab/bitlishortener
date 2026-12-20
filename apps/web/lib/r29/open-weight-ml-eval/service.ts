import { createHash } from "node:crypto";

export const ALLOWED_OPEN_WEIGHT_LICENSES = [
  "Apache-2.0",
  "MIT",
  "BSD-3-Clause",
] as const;

export type AllowedOpenWeightLicense =
  (typeof ALLOWED_OPEN_WEIGHT_LICENSES)[number];

export const OPEN_WEIGHT_TASK_DOMAINS = [
  "malicious_link_guard",
  "conversion_attribution",
  "partner_fraud",
] as const;

export type OpenWeightTaskDomain = (typeof OPEN_WEIGHT_TASK_DOMAINS)[number];

export const MIN_F1_THRESHOLD = 0.85;

export interface EvaluateOpenWeightModelGateInput {
  taskDomain: string;
  modelId: string;
  licenseSpdx: string;
  f1Score: number;
  p95LatencyMs: number;
  maxLatencyMs: number;
}

export interface OpenWeightModelGateResult {
  taskDomain: string;
  modelId: string;
  licenseSpdx: string;
  licenseApproved: true;
  f1Score: number;
  minF1Threshold: number;
  meetsF1Threshold: boolean;
  p95LatencyMs: number;
  maxLatencyMs: number;
  meetsLatencyBudget: boolean;
  passed: boolean;
  reasons: string[];
  artifactSha256: string;
}

export class DisallowedOpenWeightLicenseError extends Error {
  readonly licenseSpdx: string;
  readonly allowedLicenses: readonly string[];

  constructor(licenseSpdx: string) {
    super(
      `License "${licenseSpdx}" is not in the approved open-weight allowlist (${ALLOWED_OPEN_WEIGHT_LICENSES.join(", ")}).`,
    );
    this.name = "DisallowedOpenWeightLicenseError";
    this.licenseSpdx = licenseSpdx;
    this.allowedLicenses = ALLOWED_OPEN_WEIGHT_LICENSES;
  }
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalizeValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export function isAllowedOpenWeightLicense(
  licenseSpdx: string,
): licenseSpdx is AllowedOpenWeightLicense {
  const normalized = licenseSpdx.trim();
  return (ALLOWED_OPEN_WEIGHT_LICENSES as readonly string[]).includes(
    normalized,
  );
}

export function evaluateOpenWeightModelGate(
  params: EvaluateOpenWeightModelGateInput,
): OpenWeightModelGateResult {
  const taskDomain = params.taskDomain.trim();
  const modelId = params.modelId.trim();
  const licenseSpdx = params.licenseSpdx.trim();
  const f1Score = params.f1Score;
  const p95LatencyMs = params.p95LatencyMs;
  const maxLatencyMs = params.maxLatencyMs;

  if (!isAllowedOpenWeightLicense(licenseSpdx)) {
    throw new DisallowedOpenWeightLicenseError(licenseSpdx);
  }

  const meetsF1Threshold = f1Score >= MIN_F1_THRESHOLD;
  const meetsLatencyBudget = p95LatencyMs <= maxLatencyMs;

  const reasons: string[] = [];
  if (!meetsF1Threshold) {
    reasons.push(
      `F1 score ${f1Score} is below minimum threshold ${MIN_F1_THRESHOLD}.`,
    );
  }
  if (!meetsLatencyBudget) {
    reasons.push(
      `p95 latency ${p95LatencyMs}ms exceeds budget ${maxLatencyMs}ms.`,
    );
  }

  const canonicalPayload = canonicalJsonStringify({
    taskDomain,
    modelId,
    licenseSpdx,
    f1Score,
    p95LatencyMs,
    maxLatencyMs,
  });

  const artifactSha256 = createHash("sha256")
    .update(canonicalPayload, "utf8")
    .digest("hex");

  return {
    taskDomain,
    modelId,
    licenseSpdx,
    licenseApproved: true,
    f1Score,
    minF1Threshold: MIN_F1_THRESHOLD,
    meetsF1Threshold,
    p95LatencyMs,
    maxLatencyMs,
    meetsLatencyBudget,
    passed: meetsF1Threshold && meetsLatencyBudget,
    reasons,
    artifactSha256,
  };
}
