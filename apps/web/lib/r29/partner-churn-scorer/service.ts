export type PartnerRiskBand = "low" | "medium" | "high";

export interface PartnerChurnScorerInput {
  partnerId: string;
  daysSinceLastSale: number;
  salesLast30d: number;
  salesPrev30d: number;
  conversionRatePct: number;
}

export interface PartnerChurnScorerResult {
  partnerId: string;
  churnRiskScore: number;
  potentialScore: number;
  riskBand: PartnerRiskBand;
  recommendedAction: string;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(Math.max(0, Math.min(1, value)).toFixed(4));
}

export function scorePartnerChurnAndPotential(
  input: PartnerChurnScorerInput,
): PartnerChurnScorerResult {
  const daysSinceLastSale = Math.max(0, input.daysSinceLastSale);
  const salesLast30d = Math.max(0, input.salesLast30d);
  const salesPrev30d = Math.max(0, input.salesPrev30d);
  const conversionRatePct = Math.max(0, Math.min(100, input.conversionRatePct));

  const recencyRisk = clamp01(daysSinceLastSale / 60);
  const dropRisk =
    salesPrev30d > 0
      ? clamp01((salesPrev30d - salesLast30d) / salesPrev30d)
      : salesLast30d === 0
        ? 0.5
        : 0;
  const conversionWeakness = clamp01(1 - conversionRatePct / 10);

  const churnRiskScore = clamp01(
    recencyRisk * 0.45 + dropRisk * 0.35 + conversionWeakness * 0.2,
  );

  const growthFactor =
    salesPrev30d > 0
      ? clamp01(salesLast30d / (salesPrev30d * 1.5))
      : clamp01(salesLast30d / 10);
  const volumeFactor = clamp01(salesLast30d / 50);
  const conversionFactor = clamp01(conversionRatePct / 15);

  const potentialScore = clamp01(
    conversionFactor * 0.45 + growthFactor * 0.35 + volumeFactor * 0.2,
  );

  const riskBand: PartnerRiskBand =
    churnRiskScore >= 0.7 ? "high" : churnRiskScore >= 0.4 ? "medium" : "low";

  let recommendedAction: string;
  if (riskBand === "high" && potentialScore >= 0.5) {
    recommendedAction = "executive_winback_call";
  } else if (riskBand === "high") {
    recommendedAction = "automated_reactivation_sequence";
  } else if (riskBand === "medium" && potentialScore >= 0.6) {
    recommendedAction = "priority_enablement_checkin";
  } else if (riskBand === "medium") {
    recommendedAction = "send_optimization_playbook";
  } else if (potentialScore >= 0.7) {
    recommendedAction = "invite_to_vip_tier_expansion";
  } else {
    recommendedAction = "maintain_standard_cadence";
  }

  return {
    partnerId: input.partnerId.trim(),
    churnRiskScore,
    potentialScore,
    riskBand,
    recommendedAction,
  };
}
