import { createHmac } from "node:crypto";

export type PartnerLeaderboardTier = "bronze" | "silver" | "gold" | "platinum";

export interface PartnerLeaderboardEntryInput {
  partnerId: string;
  verifiedSalesCount: number;
  rawClicksCount: number;
  verifiedRevenueCents: number;
  verifiedSalesOnly: boolean;
  anonymizeAliases: boolean;
  signingSecret: string;
}

export interface ScoredPartnerLeaderboardEntry {
  partnerId: string;
  displayAlias: string;
  verifiedSalesCount: number;
  rawClicksCount: number;
  verifiedRevenueCents: number;
  salesPoints: number;
  clickPoints: number;
  revenuePoints: number;
  points: number;
  tier: PartnerLeaderboardTier;
  milestoneBonusCents: number;
  verifiedSalesOnly: boolean;
  anonymizeAliases: boolean;
}

export interface RankedPartnerLeaderboardEntry
  extends ScoredPartnerLeaderboardEntry {
  rank: number;
}

function toNonNegativeInt(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function resolveTierAndBonus(points: number): {
  tier: PartnerLeaderboardTier;
  milestoneBonusCents: number;
} {
  if (points >= 10_000) {
    return { tier: "platinum", milestoneBonusCents: 25_000 };
  }
  if (points >= 5_000) {
    return { tier: "gold", milestoneBonusCents: 10_000 };
  }
  if (points >= 1_000) {
    return { tier: "silver", milestoneBonusCents: 2_500 };
  }
  return { tier: "bronze", milestoneBonusCents: 0 };
}

function computePartnerAlias(
  partnerId: string,
  anonymizeAliases: boolean,
  signingSecret: string,
): string {
  const normalized = partnerId.trim();
  if (!anonymizeAliases) {
    return normalized;
  }
  if (!signingSecret) {
    throw new Error("signingSecret is required when anonymizeAliases is true.");
  }
  const digest = createHmac("sha256", signingSecret)
    .update(normalized, "utf8")
    .digest("hex");
  return `partner-${digest.slice(0, 12)}`;
}

export function scorePartnerLeaderboardEntry(
  params: PartnerLeaderboardEntryInput,
): ScoredPartnerLeaderboardEntry {
  const verifiedSalesCount = toNonNegativeInt(params.verifiedSalesCount);
  const rawClicksCount = toNonNegativeInt(params.rawClicksCount);
  const verifiedRevenueCents = toNonNegativeInt(params.verifiedRevenueCents);

  const salesPoints = verifiedSalesCount * 100;
  // When verifiedSalesOnly is enabled, raw clicks never contribute points to prevent click gaming.
  const clickPoints = params.verifiedSalesOnly ? 0 : rawClicksCount;
  const revenuePoints = Math.floor(verifiedRevenueCents / 100);
  const points = salesPoints + clickPoints + revenuePoints;

  const { tier, milestoneBonusCents } = resolveTierAndBonus(points);
  const displayAlias = computePartnerAlias(
    params.partnerId,
    params.anonymizeAliases,
    params.signingSecret,
  );

  return {
    partnerId: params.partnerId.trim(),
    displayAlias,
    verifiedSalesCount,
    rawClicksCount,
    verifiedRevenueCents,
    salesPoints,
    clickPoints,
    revenuePoints,
    points,
    tier,
    milestoneBonusCents,
    verifiedSalesOnly: params.verifiedSalesOnly,
    anonymizeAliases: params.anonymizeAliases,
  };
}

export function rankLeaderboardEntries(
  entries: readonly ScoredPartnerLeaderboardEntry[],
): RankedPartnerLeaderboardEntry[] {
  return [...entries]
    .sort((a, b) => {
      if (b.points !== a.points) {
        return b.points - a.points;
      }
      if (b.verifiedRevenueCents !== a.verifiedRevenueCents) {
        return b.verifiedRevenueCents - a.verifiedRevenueCents;
      }
      return a.displayAlias.localeCompare(b.displayAlias);
    })
    .map((entry, index) => ({
      ...entry,
      rank: index + 1,
    }));
}
