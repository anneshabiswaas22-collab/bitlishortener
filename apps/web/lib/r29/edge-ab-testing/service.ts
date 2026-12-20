import { createHash } from "node:crypto";

export interface AbBucketResult {
  arm: "control" | "variant";
  destinationUrl: string;
  bucketBps: number;
  stickyHashPrefix: string;
}

/**
 * Sticky cookie-less SHA-256 deterministic traffic bucketing (0..9999 bps).
 */
export function assignStickyAbVariant(params: {
  tenantId: string;
  experimentKey: string;
  visitorSeed: string;
  trafficSplitBps: number;
  controlUrl: string;
  variantUrl: string;
}): AbBucketResult {
  const digest = createHash("sha256")
    .update(
      `${params.tenantId}:${params.experimentKey}:${params.visitorSeed}`,
      "utf8",
    )
    .digest("hex");
  const numeric = parseInt(digest.slice(0, 8), 16);
  const bucketBps = numeric % 10_000;
  const isVariant = bucketBps < params.trafficSplitBps;
  return {
    arm: isVariant ? "variant" : "control",
    destinationUrl: isVariant ? params.variantUrl : params.controlUrl,
    bucketBps,
    stickyHashPrefix: digest.slice(0, 12),
  };
}

export interface SrmCheckResult {
  chiSquare: number;
  srmAlerted: boolean;
  expectedControl: number;
  expectedVariant: number;
}

/**
 * Pearson chi-square Sample Ratio Mismatch (SRM) check (df = 1, alpha = 0.001 => threshold 10.828).
 */
export function evaluateSampleRatioMismatch(params: {
  controlExposures: number;
  variantExposures: number;
  trafficSplitBps: number;
}): SrmCheckResult {
  const total = params.controlExposures + params.variantExposures;
  const pVariant = Math.min(
    0.9999,
    Math.max(0.0001, params.trafficSplitBps / 10_000),
  );
  const pControl = 1 - pVariant;
  const expectedControl = total * pControl;
  const expectedVariant = total * pVariant;

  if (total < 20) {
    return {
      chiSquare: 0,
      srmAlerted: false,
      expectedControl: Number(expectedControl.toFixed(2)),
      expectedVariant: Number(expectedVariant.toFixed(2)),
    };
  }

  const chiSquare =
    Math.pow(params.controlExposures - expectedControl, 2) / expectedControl +
    Math.pow(params.variantExposures - expectedVariant, 2) / expectedVariant;

  return {
    chiSquare: Number(chiSquare.toFixed(4)),
    srmAlerted: chiSquare >= 10.828,
    expectedControl: Number(expectedControl.toFixed(2)),
    expectedVariant: Number(expectedVariant.toFixed(2)),
  };
}

export interface BayesianAbSummary {
  controlRate: number;
  variantRate: number;
  relativeLiftPct: number;
  variantWinProbability: number;
  winner: "variant" | "control" | "inconclusive";
}

function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p =
    d *
    t *
    (0.31938153 +
      t *
        (-0.356563782 +
          t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

/**
 * Beta-Binomial Bayesian posterior approximation (Beta(1,1) uniform prior) for R16 stats.
 */
export function evaluateBayesianAbStats(params: {
  controlExposures: number;
  controlConversions: number;
  variantExposures: number;
  variantConversions: number;
}): BayesianAbSummary {
  const aC = 1 + Math.max(0, params.controlConversions);
  const bC =
    1 + Math.max(0, params.controlExposures - params.controlConversions);
  const aV = 1 + Math.max(0, params.variantConversions);
  const bV =
    1 + Math.max(0, params.variantExposures - params.variantConversions);

  const meanC = aC / (aC + bC);
  const meanV = aV / (aV + bV);
  const varC = (aC * bC) / (Math.pow(aC + bC, 2) * (aC + bC + 1));
  const varV = (aV * bV) / (Math.pow(aV + bV, 2) * (aV + bV + 1));

  const diffMean = meanV - meanC;
  const diffStd = Math.sqrt(varC + varV);
  const winProb = diffStd > 0 ? normalCdf(diffMean / diffStd) : 0.5;
  const relativeLiftPct = meanC > 0 ? ((meanV - meanC) / meanC) * 100 : 0;

  let winner: "variant" | "control" | "inconclusive" = "inconclusive";
  if (winProb >= 0.95) winner = "variant";
  else if (winProb <= 0.05) winner = "control";

  return {
    controlRate: Number(meanC.toFixed(6)),
    variantRate: Number(meanV.toFixed(6)),
    relativeLiftPct: Number(relativeLiftPct.toFixed(2)),
    variantWinProbability: Number(winProb.toFixed(4)),
    winner,
  };
}
