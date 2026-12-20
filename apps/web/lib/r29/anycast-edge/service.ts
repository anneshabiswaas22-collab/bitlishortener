import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { canonicalJson } from "../shared/resilience";

export interface AnycastRouteConfig {
  routeKey: string;
  originUrl: string;
  popRegion: string;
  rttBudgetMs: number;
  swrTtlSeconds: number;
  edgePop?: string;
  maxAgeSeconds?: number;
}

export type EdgeCacheMode = "hit" | "stale_while_revalidate" | "origin_fetch";

export interface EdgeRedirectEvaluation {
  cacheMode: EdgeCacheMode;
  withinSlo: boolean;
  rttBudgetMs: number;
  cacheControlHeader: string;
  edgePop: string;
}

export interface CookieLessEdgeLogInput {
  tenantId: string;
  routeKey: string;
  popRegion: string;
  cacheMode: EdgeCacheMode;
  observedRttMs: number;
  statusCode: number;
  timestampIso?: string;
  salt?: string;
}

const DEFAULT_RTT_BUDGET_MS = 12;
const DEFAULT_MAX_AGE_SECONDS = 60;

/**
 * Computes a deterministic SHA-256 digest for anonymized, cookie-less edge redirect logs.
 * Explicitly excludes cookies, raw IP addresses, authorization headers, and PII fields.
 */
export function computeCookieLessEdgeLogHash(
  input: CookieLessEdgeLogInput,
): string {
  const sanitizedPayload = {
    tenantId: input.tenantId.trim(),
    routeKey: input.routeKey.trim(),
    popRegion: input.popRegion.trim(),
    cacheMode: input.cacheMode,
    observedRttMs: Math.max(0, Math.round(input.observedRttMs * 100) / 100),
    statusCode: Math.trunc(input.statusCode),
    timestampBucket: (input.timestampIso ?? new Date().toISOString()).slice(
      0,
      16,
    ),
    salt: input.salt ?? "",
  };

  return createHash("sha256")
    .update(canonicalJson(sanitizedPayload), "utf8")
    .digest("hex");
}

/**
 * Signs a cache purge token for a specific tenant and routeKey using HMAC-SHA256.
 */
export function signCachePurgeToken(
  tenantId: string,
  routeKey: string,
  signingSecret: string,
): string {
  const normalizedTenant = tenantId.trim();
  const normalizedRoute = routeKey.trim();
  if (!normalizedTenant || !normalizedRoute) {
    throw new Error("tenantId and routeKey are required to sign purge token.");
  }
  if (!signingSecret || signingSecret.length < 16) {
    throw new Error("signingSecret must be at least 16 characters.");
  }

  return createHmac("sha256", signingSecret)
    .update(`f41-purge:${normalizedTenant}:${normalizedRoute}`, "utf8")
    .digest("hex");
}

/**
 * Verifies a cache purge token in constant time using node:crypto timingSafeEqual.
 */
export function verifyCachePurgeToken(
  tenantId: string,
  routeKey: string,
  token: string,
  signingSecret: string,
): boolean {
  if (!token || typeof token !== "string") {
    return false;
  }
  let expectedHex: string;
  try {
    expectedHex = signCachePurgeToken(tenantId, routeKey, signingSecret);
  } catch {
    return false;
  }

  const providedBuf = Buffer.from(token.trim(), "utf8");
  const expectedBuf = Buffer.from(expectedHex, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Evaluates a sub-12ms anycast edge redirect decision against cache state and RTT SLO budget.
 */
export function evaluateAnycastRedirect(
  config: AnycastRouteConfig,
  params: { cacheHit: boolean; observedRttMs: number },
): EdgeRedirectEvaluation {
  const rttBudgetMs =
    Number.isFinite(config.rttBudgetMs) && config.rttBudgetMs > 0
      ? config.rttBudgetMs
      : DEFAULT_RTT_BUDGET_MS;
  const swrTtlSeconds =
    Number.isFinite(config.swrTtlSeconds) && config.swrTtlSeconds >= 0
      ? Math.trunc(config.swrTtlSeconds)
      : 0;
  const maxAgeSeconds =
    config.maxAgeSeconds !== undefined &&
    Number.isFinite(config.maxAgeSeconds) &&
    config.maxAgeSeconds >= 0
      ? Math.trunc(config.maxAgeSeconds)
      : DEFAULT_MAX_AGE_SECONDS;
  const observedRttMs = Math.max(0, params.observedRttMs);
  const withinSlo = observedRttMs <= rttBudgetMs;

  let cacheMode: EdgeCacheMode;
  if (params.cacheHit) {
    cacheMode = "hit";
  } else if (swrTtlSeconds > 0 && observedRttMs <= rttBudgetMs * 2) {
    cacheMode = "stale_while_revalidate";
  } else {
    cacheMode = "origin_fetch";
  }

  const cacheControlHeader =
    cacheMode === "origin_fetch"
      ? `public, max-age=0, s-maxage=${maxAgeSeconds}, stale-while-revalidate=${swrTtlSeconds}`
      : `public, max-age=${maxAgeSeconds}, s-maxage=${maxAgeSeconds}, stale-while-revalidate=${swrTtlSeconds}`;

  const edgePop =
    (config.edgePop ?? config.popRegion).trim() || "global-anycast";

  return {
    cacheMode,
    withinSlo,
    rttBudgetMs,
    cacheControlHeader,
    edgePop,
  };
}
