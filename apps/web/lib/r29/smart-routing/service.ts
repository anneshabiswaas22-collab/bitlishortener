import { timingSafeEqual } from "node:crypto";
import { signPayloadHmacSha256 } from "@/lib/auth/fail-closed-guard";
import { canonicalJson } from "../shared/resilience";

export interface SmartRoutingRule {
  id: string;
  countryCodes?: string[];
  deviceTypes?: Array<"mobile" | "desktop" | "tablet">;
  osList?: Array<"ios" | "android" | "macos" | "windows" | "linux">;
  startHourUtc?: number;
  endHourUtc?: number;
  targetUrl: string;
  nextRuleId?: string;
}

export interface DagValidationResult {
  valid: boolean;
  cycleNodes: string[];
}

/**
 * Deterministic 3-color DFS DAG cycle validator to prevent infinite routing loops on save.
 */
export function validateRoutingDag(
  rules: readonly SmartRoutingRule[],
): DagValidationResult {
  const byId = new Map<string, SmartRoutingRule>();
  for (const rule of rules) {
    byId.set(rule.id, rule);
  }

  // 0 = unvisited, 1 = visiting, 2 = visited
  const state = new Map<string, number>();
  const cycleNodes: string[] = [];

  const dfs = (id: string, stack: string[]): boolean => {
    state.set(id, 1);
    const rule = byId.get(id);
    if (rule?.nextRuleId && byId.has(rule.nextRuleId)) {
      const nextId = rule.nextRuleId;
      const nextState = state.get(nextId) ?? 0;
      if (nextState === 1) {
        const idx = stack.indexOf(nextId);
        cycleNodes.push(...stack.slice(idx), nextId);
        return true;
      }
      if (nextState === 0 && dfs(nextId, [...stack, nextId])) {
        return true;
      }
    }
    state.set(id, 2);
    return false;
  };

  for (const rule of rules) {
    if ((state.get(rule.id) ?? 0) === 0) {
      if (dfs(rule.id, [rule.id])) {
        return { valid: false, cycleNodes };
      }
    }
  }

  return { valid: true, cycleNodes: [] };
}

export interface RoutingRequestContext {
  countryCode: string;
  deviceType: "mobile" | "desktop" | "tablet";
  os: "ios" | "android" | "macos" | "windows" | "linux";
  hourUtc: number;
}

export function evaluateSmartRouting(params: {
  rules: readonly SmartRoutingRule[];
  defaultUrl: string;
  context: RoutingRequestContext;
}): {
  matchedRuleId: string | null;
  destinationUrl: string;
  ipStored: false;
} {
  const upperCountry = params.context.countryCode.toUpperCase();
  for (const rule of params.rules) {
    if (
      rule.countryCodes &&
      rule.countryCodes.length > 0 &&
      !rule.countryCodes.map((c) => c.toUpperCase()).includes(upperCountry)
    ) {
      continue;
    }
    if (
      rule.deviceTypes &&
      rule.deviceTypes.length > 0 &&
      !rule.deviceTypes.includes(params.context.deviceType)
    ) {
      continue;
    }
    if (
      rule.osList &&
      rule.osList.length > 0 &&
      !rule.osList.includes(params.context.os)
    ) {
      continue;
    }
    if (
      rule.startHourUtc !== undefined &&
      rule.endHourUtc !== undefined &&
      (params.context.hourUtc < rule.startHourUtc ||
        params.context.hourUtc > rule.endHourUtc)
    ) {
      continue;
    }
    return {
      matchedRuleId: rule.id,
      destinationUrl: rule.targetUrl,
      ipStored: false,
    };
  }
  return {
    matchedRuleId: null,
    destinationUrl: params.defaultUrl,
    ipStored: false,
  };
}

export function signCompiledRuleset(params: {
  tenantId: string;
  rulesetKey: string;
  defaultUrl: string;
  rules: readonly SmartRoutingRule[];
  signingSecret: string;
}): string {
  const payload = canonicalJson({
    tenantId: params.tenantId,
    rulesetKey: params.rulesetKey,
    defaultUrl: params.defaultUrl,
    rules: params.rules,
  });
  return signPayloadHmacSha256(payload, params.signingSecret);
}

export function verifyCompiledRulesetSignature(params: {
  tenantId: string;
  rulesetKey: string;
  defaultUrl: string;
  rules: readonly SmartRoutingRule[];
  signature: string;
  signingSecret: string;
}): boolean {
  const expected = signCompiledRuleset(params);
  const sigBuf = Buffer.from(params.signature, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return timingSafeEqual(sigBuf, expBuf);
}
