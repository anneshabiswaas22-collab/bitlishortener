import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { canonicalJson } from "../shared/resilience";

export type KycStatus = "pending" | "submitted" | "verified" | "rejected";

export type FairUseTier =
  | "starter_25k"
  | "growth_100k"
  | "scale_1m"
  | "enterprise_custom";

export const KYC_STATUSES: readonly KycStatus[] = [
  "pending",
  "submitted",
  "verified",
  "rejected",
] as const;

export const FAIR_USE_TIERS: readonly FairUseTier[] = [
  "starter_25k",
  "growth_100k",
  "scale_1m",
  "enterprise_custom",
] as const;

const KYC_TRANSITIONS: Readonly<Record<KycStatus, readonly KycStatus[]>> = {
  pending: ["submitted"],
  submitted: ["verified", "rejected"],
  verified: [],
  rejected: ["submitted"],
};

const FAIR_USE_CLICK_QUOTAS: Readonly<Record<FairUseTier, number>> = {
  starter_25k: 25_000,
  growth_100k: 100_000,
  scale_1m: 1_000_000,
  enterprise_custom: 10_000_000,
};

const DEFAULT_COMPETITOR_TAKE_RATE_BPS = 500; // 5.00%

export function isValidKycTransition(from: KycStatus, to: KycStatus): boolean {
  const allowed = KYC_TRANSITIONS[from];
  return allowed.includes(to);
}

export interface ZeroGmvTaxSummaryParams {
  monthlyGmvCents: number;
  flatPlanCents: number;
  fairUseTier: FairUseTier;
  monthlyClicks: number;
}

export interface ZeroGmvTaxSummary {
  gmvTaxBps: 0;
  gmvTaxCents: 0;
  flatFeeCents: number;
  competitorTakeRateCents: number;
  savingsCents: number;
  fairUseExceeded: boolean;
  clickQuota: number;
}

export function calculateZeroGmvTaxSummary(
  params: ZeroGmvTaxSummaryParams,
): ZeroGmvTaxSummary {
  const monthlyGmvCents = Math.max(0, Math.round(params.monthlyGmvCents));
  const flatFeeCents = Math.max(0, Math.round(params.flatPlanCents));
  const monthlyClicks = Math.max(0, Math.round(params.monthlyClicks));
  const clickQuota = FAIR_USE_CLICK_QUOTAS[params.fairUseTier];
  const competitorTakeRateCents = Math.round(
    (monthlyGmvCents * DEFAULT_COMPETITOR_TAKE_RATE_BPS) / 10_000,
  );
  const savingsCents = Math.max(0, competitorTakeRateCents - flatFeeCents);

  return {
    gmvTaxBps: 0,
    gmvTaxCents: 0,
    flatFeeCents,
    competitorTakeRateCents,
    savingsCents,
    fairUseExceeded: monthlyClicks > clickQuota,
    clickQuota,
  };
}

export interface PartnerPortalSessionParams {
  tenantId: string;
  partnerSlug: string;
  portalDomain: string;
  signingSecret: string;
}

function buildPartnerPortalSessionPayload(
  params: Omit<PartnerPortalSessionParams, "signingSecret">,
): string {
  return canonicalJson({
    portalDomain: params.portalDomain.trim().toLowerCase(),
    partnerSlug: params.partnerSlug.trim().toLowerCase(),
    tenantId: params.tenantId.trim(),
  });
}

export function signPartnerPortalSession(
  params: PartnerPortalSessionParams,
): string {
  if (!params.signingSecret || params.signingSecret.length < 16) {
    throw new Error("Signing secret must be at least 16 characters.");
  }
  const payload = buildPartnerPortalSessionPayload(params);
  return createHmac("sha256", params.signingSecret)
    .update(payload, "utf8")
    .digest("hex");
}

export function verifyPartnerPortalSession(
  params: PartnerPortalSessionParams & { signature: string },
): boolean {
  if (!params.signature || typeof params.signature !== "string") {
    return false;
  }
  if (!params.signingSecret || params.signingSecret.length < 16) {
    return false;
  }
  const expected = signPartnerPortalSession(params);
  const providedBuf = Buffer.from(params.signature, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

export function computePartnerPortalChecksum(payload: unknown): string {
  return createHash("sha256")
    .update(canonicalJson(payload), "utf8")
    .digest("hex");
}
