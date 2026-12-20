import { createHash } from "node:crypto";
import { canonicalJson } from "../shared/resilience";

export type AttributionModelType = "linear" | "time_decay" | "shapley";

export interface TouchpointInput {
  channel: string;
  hoursBeforeConversion: number;
  weight?: number;
}

export interface ChannelCredit {
  channel: string;
  rawCredit: number;
  smoothedCredit: number;
  revenueCents: number;
}

export interface MultiTouchAttributionResult {
  model: AttributionModelType;
  totalRevenueCents: number;
  bayesianPrior: number;
  anonymizedGraphHash: string;
  credits: ChannelCredit[];
}

export function computeAnonymizedTouchGraphHash(
  tenantId: string,
  touchpoints: readonly TouchpointInput[],
): string {
  return createHash("sha256")
    .update(
      canonicalJson({
        tenantId,
        touchpoints: touchpoints.map((t) => ({
          channel: t.channel,
          hoursBeforeConversion: t.hoursBeforeConversion,
        })),
      }),
      "utf8",
    )
    .digest("hex");
}

function factorial(n: number): number {
  let acc = 1;
  for (let i = 2; i <= n; i += 1) {
    acc *= i;
  }
  return acc;
}

/**
 * Exact Shapley value over distinct channels in the touch sequence.
 * Characteristic function v(S) = sum of distinct channel intrinsic weights in S
 * plus synergy bonus for multi-channel coalitions (normalized to 1.0 across grand coalition).
 */
function computeShapleyWeights(
  touchpoints: readonly TouchpointInput[],
): Map<string, number> {
  const channelWeights = new Map<string, number>();
  for (const tp of touchpoints) {
    const prev = channelWeights.get(tp.channel) ?? 0;
    const base = tp.weight !== undefined && tp.weight > 0 ? tp.weight : 1;
    channelWeights.set(tp.channel, prev + base);
  }

  const channels = Array.from(channelWeights.keys()).slice(0, 10);
  const n = channels.length;
  const result = new Map<string, number>();
  if (n === 0) return result;
  if (n === 1) {
    result.set(channels[0], 1);
    return result;
  }

  const v = (mask: number): number => {
    if (mask === 0) return 0;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < n; i += 1) {
      if ((mask & (1 << i)) !== 0) {
        sum += channelWeights.get(channels[i]) ?? 1;
        count += 1;
      }
    }
    const synergy = count > 1 ? 1 + 0.1 * (count - 1) : 1;
    return sum * synergy;
  };

  const nFact = factorial(n);
  const totalMasks = 1 << n;
  let totalPhi = 0;

  for (let i = 0; i < n; i += 1) {
    let phi = 0;
    const bit = 1 << i;
    for (let mask = 0; mask < totalMasks; mask += 1) {
      if ((mask & bit) !== 0) continue;
      let sSize = 0;
      for (let b = 0; b < n; b += 1) {
        if ((mask & (1 << b)) !== 0) sSize += 1;
      }
      const weight = (factorial(sSize) * factorial(n - sSize - 1)) / nFact;
      phi += weight * (v(mask | bit) - v(mask));
    }
    result.set(channels[i], phi);
    totalPhi += phi;
  }

  if (totalPhi > 0) {
    for (const [ch, val] of result.entries()) {
      result.set(ch, val / totalPhi);
    }
  }
  return result;
}

export function evaluateMultiTouchAttribution(params: {
  tenantId: string;
  model: AttributionModelType;
  touchpoints: readonly TouchpointInput[];
  totalRevenueCents: number;
  halfLifeHours?: number;
  bayesianPrior?: number;
}): MultiTouchAttributionResult {
  const halfLife = Math.max(1, params.halfLifeHours ?? 168);
  const prior = Math.min(0.5, Math.max(0, params.bayesianPrior ?? 0.1));
  const anonymizedGraphHash = computeAnonymizedTouchGraphHash(
    params.tenantId,
    params.touchpoints,
  );

  if (params.touchpoints.length === 0) {
    return {
      model: params.model,
      totalRevenueCents: params.totalRevenueCents,
      bayesianPrior: prior,
      anonymizedGraphHash,
      credits: [],
    };
  }

  const rawByChannel = new Map<string, number>();

  if (params.model === "linear") {
    const share = 1 / params.touchpoints.length;
    for (const tp of params.touchpoints) {
      rawByChannel.set(tp.channel, (rawByChannel.get(tp.channel) ?? 0) + share);
    }
  } else if (params.model === "time_decay") {
    let totalWeight = 0;
    const weighted = params.touchpoints.map((tp) => {
      const w = Math.pow(0.5, Math.max(0, tp.hoursBeforeConversion) / halfLife);
      totalWeight += w;
      return { channel: tp.channel, w };
    });
    for (const entry of weighted) {
      const share = totalWeight > 0 ? entry.w / totalWeight : 0;
      rawByChannel.set(
        entry.channel,
        (rawByChannel.get(entry.channel) ?? 0) + share,
      );
    }
  } else {
    const shapley = computeShapleyWeights(params.touchpoints);
    for (const [ch, val] of shapley.entries()) {
      rawByChannel.set(ch, val);
    }
  }

  // Bayesian prior smoothing for sparse touches
  const channels = Array.from(rawByChannel.keys());
  const uniformPrior = 1 / channels.length;
  const credits: ChannelCredit[] = channels.map((channel) => {
    const rawCredit = rawByChannel.get(channel) ?? 0;
    const smoothedCredit = (1 - prior) * rawCredit + prior * uniformPrior;
    return {
      channel,
      rawCredit: Number(rawCredit.toFixed(6)),
      smoothedCredit: Number(smoothedCredit.toFixed(6)),
      revenueCents: Math.round(params.totalRevenueCents * smoothedCredit),
    };
  });

  return {
    model: params.model,
    totalRevenueCents: params.totalRevenueCents,
    bayesianPrior: prior,
    anonymizedGraphHash,
    credits,
  };
}
