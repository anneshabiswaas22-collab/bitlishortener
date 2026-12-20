import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type AppealStatus = "active" | "appeal_submitted" | "cleared" | "upheld";

export type ClickFraudVerdict = "allow" | "block" | "challenge";

export interface ClickFraudSignalInput {
  asnHash: string;
  tlsFingerprintHash: string;
  referrerEmailHash: string;
  buyerEmailHash: string;
  couponExtensionDetected: boolean;
  clicksPerMinute: number;
}

export interface ClickFraudEvaluation {
  anomalyScore: number;
  selfRefBlocked: boolean;
  reasons: string[];
  verdict: ClickFraudVerdict;
}

export interface SignFraudVerdictParams {
  tenantId: string;
  ruleKey: string;
  verdict: string;
  anomalyScore: number;
  signingSecret: string;
}

export interface VerifyFraudVerdictParams extends SignFraudVerdictParams {
  signature: string;
}

const APPEAL_TRANSITIONS: Record<AppealStatus, ReadonlyArray<AppealStatus>> = {
  active: ["appeal_submitted"],
  appeal_submitted: ["cleared", "upheld"],
  cleared: [],
  upheld: [],
};

export function isAppealStatus(value: unknown): value is AppealStatus {
  return (
    value === "active" ||
    value === "appeal_submitted" ||
    value === "cleared" ||
    value === "upheld"
  );
}

export function isValidAppealTransition(
  from: AppealStatus,
  to: AppealStatus,
): boolean {
  return APPEAL_TRANSITIONS[from].includes(to);
}

function constantTimeStringEqual(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left, "utf8");
  const rightBuf = Buffer.from(right, "utf8");
  if (leftBuf.length !== rightBuf.length) {
    return false;
  }
  return timingSafeEqual(leftBuf, rightBuf);
}

export function evaluateClickFraudSignal(
  params: ClickFraudSignalInput,
): ClickFraudEvaluation {
  const referrerHash = params.referrerEmailHash.trim().toLowerCase();
  const buyerHash = params.buyerEmailHash.trim().toLowerCase();
  const reasons: string[] = [];
  let score = 0;
  let selfRefBlocked = false;

  if (
    referrerHash.length > 0 &&
    buyerHash.length > 0 &&
    constantTimeStringEqual(referrerHash, buyerHash)
  ) {
    selfRefBlocked = true;
    score += 80;
    reasons.push("self_referral_hash_match");
  }

  if (params.couponExtensionDetected) {
    score += 45;
    reasons.push("coupon_extension_detected");
  }

  const cpm = Number.isFinite(params.clicksPerMinute)
    ? Math.max(0, params.clicksPerMinute)
    : 0;
  if (cpm >= 100) {
    score += 60;
    reasons.push("extreme_click_velocity");
  } else if (cpm >= 50) {
    score += 40;
    reasons.push("high_click_velocity");
  } else if (cpm >= 20) {
    score += 15;
    reasons.push("elevated_click_velocity");
  }

  const anomalyScore = Math.min(100, Math.max(0, Math.round(score)));
  const verdict: ClickFraudVerdict =
    anomalyScore >= 80 ? "block" : anomalyScore >= 40 ? "challenge" : "allow";

  return {
    anomalyScore,
    selfRefBlocked,
    reasons,
    verdict,
  };
}

function canonicalVerdictPayload(params: {
  tenantId: string;
  ruleKey: string;
  verdict: string;
  anomalyScore: number;
}): string {
  return JSON.stringify({
    anomalyScore: params.anomalyScore,
    ruleKey: params.ruleKey,
    tenantId: params.tenantId,
    verdict: params.verdict,
  });
}

export function signFraudVerdict(params: SignFraudVerdictParams): string {
  const payload = canonicalVerdictPayload(params);
  return createHmac("sha256", params.signingSecret)
    .update(payload, "utf8")
    .digest("hex");
}

export function verifyFraudVerdict(params: VerifyFraudVerdictParams): boolean {
  if (!params.signature || typeof params.signature !== "string") {
    return false;
  }
  const expected = signFraudVerdict({
    tenantId: params.tenantId,
    ruleKey: params.ruleKey,
    verdict: params.verdict,
    anomalyScore: params.anomalyScore,
    signingSecret: params.signingSecret,
  });
  return constantTimeStringEqual(params.signature, expected);
}

export function computeFraudAuditChecksum(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(value), "utf8")
    .digest("hex");
}
