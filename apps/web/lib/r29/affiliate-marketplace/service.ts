export type MarketplaceTier = "emerging" | "verified" | "premier";

export interface MarketplaceEligibilityInput {
  verifiedGmvCents: number;
  minPayoutRating: number;
  optInEnabled: boolean;
  nicheTag: string;
}

export interface MarketplaceEligibilityResult {
  eligible: boolean;
  tier: MarketplaceTier;
  reason: string;
}

export interface RankableMarketplaceProgram {
  programKey: string;
  nicheTag: string;
  verifiedGmvCents: number;
  minPayoutRating?: number;
}

export const MIN_MARKETPLACE_RATING = 3.5;
export const VERIFIED_GMV_THRESHOLD_CENTS = 1_000_000;
export const PREMIER_GMV_THRESHOLD_CENTS = 10_000_000;

export function evaluateMarketplaceEligibility(
  input: MarketplaceEligibilityInput,
): MarketplaceEligibilityResult {
  const normalizedNiche = input.nicheTag.trim();
  const safeGmv =
    Number.isFinite(input.verifiedGmvCents) && input.verifiedGmvCents > 0
      ? Math.floor(input.verifiedGmvCents)
      : 0;

  if (!input.optInEnabled) {
    return {
      eligible: false,
      tier: "emerging",
      reason: "Program has not opted in to marketplace discovery.",
    };
  }

  if (!normalizedNiche) {
    return {
      eligible: false,
      tier: "emerging",
      reason: "A non-empty nicheTag is required for marketplace discovery.",
    };
  }

  if (
    !Number.isFinite(input.minPayoutRating) ||
    input.minPayoutRating < MIN_MARKETPLACE_RATING
  ) {
    return {
      eligible: false,
      tier: "emerging",
      reason: `Program rating must be at least ${MIN_MARKETPLACE_RATING.toFixed(1)} to prevent spammy low-rating listings.`,
    };
  }

  let tier: MarketplaceTier = "emerging";
  if (safeGmv >= PREMIER_GMV_THRESHOLD_CENTS && input.minPayoutRating >= 4.5) {
    tier = "premier";
  } else if (
    safeGmv >= VERIFIED_GMV_THRESHOLD_CENTS &&
    input.minPayoutRating >= 4.0
  ) {
    tier = "verified";
  }

  return {
    eligible: true,
    tier,
    reason: `Eligible for ${tier} marketplace tier.`,
  };
}

function computeNicheFitScore(
  programNiche: string,
  targetNiche: string,
): number {
  if (!targetNiche) return 0;
  const p = programNiche.trim().toLowerCase();
  const t = targetNiche.trim().toLowerCase();
  if (!p || !t) return 0;
  if (p === t) return 2;
  if (p.includes(t) || t.includes(p)) return 1;
  return 0;
}

export function rankMarketplacePrograms<
  T extends RankableMarketplaceProgram,
>(input: { programs: T[]; targetNiche?: string }): T[] {
  const target = (input.targetNiche ?? "").trim().toLowerCase();
  return [...input.programs].sort((a, b) => {
    const fitDiff =
      computeNicheFitScore(b.nicheTag, target) -
      computeNicheFitScore(a.nicheTag, target);
    if (fitDiff !== 0) return fitDiff;

    const gmvDiff = (b.verifiedGmvCents ?? 0) - (a.verifiedGmvCents ?? 0);
    if (gmvDiff !== 0) return gmvDiff;

    const ratingDiff = (b.minPayoutRating ?? 0) - (a.minPayoutRating ?? 0);
    if (ratingDiff !== 0) return ratingDiff;

    return a.programKey.localeCompare(b.programKey);
  });
}
