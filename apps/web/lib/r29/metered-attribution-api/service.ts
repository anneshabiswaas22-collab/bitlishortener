export type MeteredPlanTier = "free" | "pro" | "growth" | "enterprise";

export interface MeteredUsageBillingInput {
  planTier: string;
  includedUnits: number;
  consumedUnits: number;
  unitOveragePriceMicroCents?: number;
}

export interface MeteredUsageBillingResult {
  planTier: string;
  includedUnits: number;
  consumedUnits: number;
  overageUnits: number;
  unitOveragePriceMicroCents: number;
  overageCents: number;
  utilizationPct: number;
  softCapExceeded: boolean;
  hardCapExceeded: boolean;
}

const SOFT_CAP_THRESHOLD_PCT = 80;
const MICRO_CENTS_PER_CENT = 1_000_000;

export function computeMeteredUsageBilling(
  input: MeteredUsageBillingInput,
): MeteredUsageBillingResult {
  const normalizedTier = input.planTier.trim().toLowerCase();
  const includedUnits = Math.max(
    0,
    Math.floor(Number.isFinite(input.includedUnits) ? input.includedUnits : 0),
  );
  const consumedUnits = Math.max(
    0,
    Math.floor(Number.isFinite(input.consumedUnits) ? input.consumedUnits : 0),
  );
  const unitOveragePriceMicroCents = Math.max(
    0,
    Math.floor(
      input.unitOveragePriceMicroCents !== undefined &&
        Number.isFinite(input.unitOveragePriceMicroCents)
        ? input.unitOveragePriceMicroCents
        : 0,
    ),
  );

  const overageUnits = Math.max(0, consumedUnits - includedUnits);
  const overageCents =
    overageUnits > 0 && unitOveragePriceMicroCents > 0
      ? Math.ceil(
          (overageUnits * unitOveragePriceMicroCents) / MICRO_CENTS_PER_CENT,
        )
      : 0;

  const utilizationPct =
    includedUnits > 0
      ? Math.round((consumedUnits / includedUnits) * 10_000) / 100
      : consumedUnits > 0
        ? 100
        : 0;

  const softCapExceeded = utilizationPct >= SOFT_CAP_THRESHOLD_PCT;
  const hardCapExceeded =
    normalizedTier === "free" && consumedUnits > includedUnits;

  return {
    planTier: normalizedTier,
    includedUnits,
    consumedUnits,
    overageUnits,
    unitOveragePriceMicroCents,
    overageCents,
    utilizationPct,
    softCapExceeded,
    hardCapExceeded,
  };
}
