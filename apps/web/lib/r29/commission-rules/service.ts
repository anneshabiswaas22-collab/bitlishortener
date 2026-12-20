import { createHash } from "node:crypto";
import { canonicalJson } from "../shared/resilience";

export type CommissionRuleType =
  | "flat"
  | "tiered_recurring"
  | "lifetime"
  | "milestone_bounty";

export interface CommissionTier {
  minRevenueCents: number;
  rateBps: number;
}

export interface CommissionSimulationResult {
  effectiveRateBps: number;
  monthlyCommissionCents: number;
  totalProjectedPayoutCents: number;
  bountyCents: number;
  netMarginPct: number;
  snapshotHash: string;
}

/**
 * Declarative RevOps tiered/recurring/lifetime commission calculator + immutable deal-time snapshot.
 */
export function evaluateCommissionRule(params: {
  tenantId: string;
  ruleKey: string;
  ruleType: CommissionRuleType;
  baseRateBps: number;
  tiers?: readonly CommissionTier[];
  recurringMonths: number;
  bountyCents?: number;
  simulatedMonthlyRevenueCents: number;
  grossMarginBps?: number;
}): CommissionSimulationResult {
  const sortedTiers = [...(params.tiers ?? [])].sort(
    (a, b) => a.minRevenueCents - b.minRevenueCents,
  );

  let effectiveRateBps = params.baseRateBps;
  for (const tier of sortedTiers) {
    if (params.simulatedMonthlyRevenueCents >= tier.minRevenueCents) {
      effectiveRateBps = tier.rateBps;
    }
  }

  const effectiveMonths =
    params.ruleType === "lifetime"
      ? Math.max(24, params.recurringMonths)
      : params.ruleType === "flat"
        ? 1
        : Math.max(1, params.recurringMonths);

  const monthlyCommissionCents = Math.round(
    (params.simulatedMonthlyRevenueCents * effectiveRateBps) / 10_000,
  );
  const bountyCents = Math.max(0, params.bountyCents ?? 0);
  const totalProjectedPayoutCents =
    monthlyCommissionCents * effectiveMonths + bountyCents;

  const totalRevenue = params.simulatedMonthlyRevenueCents * effectiveMonths;
  const grossMarginBps = Math.min(
    10_000,
    Math.max(1000, params.grossMarginBps ?? 8000),
  );
  const grossProfitCents = (totalRevenue * grossMarginBps) / 10_000;
  const netMarginPct =
    totalRevenue > 0
      ? Number(
          (
            ((grossProfitCents - totalProjectedPayoutCents) / totalRevenue) *
            100
          ).toFixed(2),
        )
      : 0;

  const snapshotHash = createHash("sha256")
    .update(
      canonicalJson({
        tenantId: params.tenantId,
        ruleKey: params.ruleKey,
        ruleType: params.ruleType,
        baseRateBps: params.baseRateBps,
        tiers: sortedTiers,
        recurringMonths: effectiveMonths,
        bountyCents,
      }),
      "utf8",
    )
    .digest("hex");

  return {
    effectiveRateBps,
    monthlyCommissionCents,
    totalProjectedPayoutCents,
    bountyCents,
    netMarginPct,
    snapshotHash,
  };
}
