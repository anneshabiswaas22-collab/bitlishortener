import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch2Request,
  extractBatch2TenantId,
  getR29Batch2Runtime,
  type R29Batch2Runtime,
} from "../../batch2/composition-root";
import type { F06StateRow } from "../../batch2/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "../../shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
  type CloudEventEnvelope,
} from "../../shared/resilience";

export const F06_FEATURE_CODE = "R29-F06";
export const F06_ROUTE_KEY =
  "/api/v2/bitlishortener/geo-device-a-b-split-link-routing";
export const F06_EVENT_TYPE =
  "com.meridian.r29.geo_device_a_b_split_link_routing.v1";

const DEFAULT_FALLBACK_URL = "https://meridian.example/fallback";
const DEFAULT_RRF_K = 60;
const JSON_NO_STORE_HEADERS: Record<string, string> = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

export const f06VariantSchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(120).optional(),
  destinationUrl: z.string().url(),
  weight: z.number().min(0).max(10_000).default(100),
  priority: z.number().int().min(0).max(1_000).optional(),
  countries: z.array(z.string().trim().min(2).max(8)).max(64).optional(),
  regions: z.array(z.string().trim().min(1).max(32)).max(64).optional(),
  devices: z.array(z.string().trim().min(1).max(32)).max(16).optional(),
  osList: z.array(z.string().trim().min(1).max(32)).max(16).optional(),
  estimatedLatencyMs: z.number().min(0).max(60_000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f06EvaluationContextSchema = z.object({
  country: z.string().trim().min(2).max(8).optional(),
  region: z.string().trim().min(1).max(32).optional(),
  device: z.string().trim().min(1).max(32).optional(),
  os: z.string().trim().min(1).max(32).optional(),
  subjectKey: z.string().trim().min(1).max(256).optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
});

export const f06CreateSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  tenantId: z.string().trim().min(1).optional(),
  ruleName: z.string().trim().min(1).max(160),
  shortSlug: z.string().trim().min(1).max(128).optional(),
  defaultUrl: z.string().url().optional(),
  status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
  rrfK: z.number().int().min(1).max(1_000).optional(),
  variants: z.array(f06VariantSchema).max(64).optional(),
  evaluationContext: f06EvaluationContextSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f06UpdateSchema = z.object({
  id: z.string().trim().min(1),
  workspaceId: z.string().trim().min(1).optional(),
  tenantId: z.string().trim().min(1).optional(),
  expectedVersion: z.number().int().min(1),
  ruleName: z.string().trim().min(1).max(160).optional(),
  shortSlug: z.string().trim().min(1).max(128).optional(),
  defaultUrl: z.string().url().optional(),
  status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
  rrfK: z.number().int().min(1).max(1_000).optional(),
  variants: z.array(f06VariantSchema).max(64).optional(),
  evaluationContext: f06EvaluationContextSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type F06Variant = z.infer<typeof f06VariantSchema>;
export type F06EvaluationContext = z.infer<typeof f06EvaluationContextSchema>;
export type F06CreateInput = z.infer<typeof f06CreateSchema>;
export type F06UpdateInput = z.infer<typeof f06UpdateSchema>;

export interface PredicatePlanStep {
  dimension: "country" | "region" | "device" | "os";
  targetValue: string;
  selectivity: number;
  estimatedCost: number;
}

export interface PlannedVariantCandidate {
  variant: F06Variant;
  eligible: boolean;
  predicateScore: number;
  matchedDimensions: Array<"country" | "region" | "device" | "os">;
  prunedBy: "country" | "region" | "device" | "os" | null;
}

export interface QueryPlannerResult {
  pushedPredicates: PredicatePlanStep[];
  estimatedPlanCost: number;
  evaluatedCount: number;
  eligibleCount: number;
  prunedCount: number;
  candidates: PlannedVariantCandidate[];
}

export interface RrfRankedCandidate {
  variantId: string;
  destinationUrl: string;
  weight: number;
  predicateScore: number;
  predicateRank: number;
  weightRank: number;
  latencyRank: number;
  rrfScore: number;
}

export interface SplitAssignmentResult {
  selectedVariantId: string | null;
  destinationUrl: string;
  bucketHashSha256: string;
  normalizedBucket: number;
  totalWeight: number;
  strategy: "sha256_weighted_ab" | "fallback_default";
}

export interface F06RoutingDecision {
  planner: QueryPlannerResult;
  rrfK: number;
  rrfRankings: RrfRankedCandidate[];
  assignment: SplitAssignmentResult;
}

interface StoredF06Payload {
  shortSlug: string | null;
  defaultUrl: string;
  rrfK: number;
  variants: F06Variant[];
  evaluationContext: F06EvaluationContext;
  routingDecision: F06RoutingDecision;
  metadata: Record<string, unknown>;
}

function normalizeToken(value: string | undefined): string {
  return (value || "").trim().toLowerCase();
}

function listContainsNormalized(
  list: string[] | undefined,
  target: string,
): boolean {
  if (!list || list.length === 0) {
    return false;
  }
  const normalizedTarget = normalizeToken(target);
  for (let i = 0; i < list.length; i += 1) {
    if (normalizeToken(list[i]) === normalizedTarget) {
      return true;
    }
  }
  return false;
}

/**
 * Cost-based query planner with predicate pushdown across country, region, device, and OS.
 * Computes selectivity per active context predicate, orders predicates by ascending selectivity/cost,
 * and prunes ineligible variants early while scoring predicate specificity.
 */
export function planRoutingPredicates(
  variants: F06Variant[],
  context: F06EvaluationContext,
): QueryPlannerResult {
  const dimensions: Array<{
    dimension: "country" | "region" | "device" | "os";
    targetValue: string;
    baseCost: number;
    scoreWeight: number;
    getValues: (variant: F06Variant) => string[] | undefined;
  }> = [
    {
      dimension: "country",
      targetValue: normalizeToken(context.country),
      baseCost: 1.0,
      scoreWeight: 0.35,
      getValues: (v) => v.countries,
    },
    {
      dimension: "region",
      targetValue: normalizeToken(context.region),
      baseCost: 1.2,
      scoreWeight: 0.25,
      getValues: (v) => v.regions,
    },
    {
      dimension: "device",
      targetValue: normalizeToken(context.device),
      baseCost: 1.4,
      scoreWeight: 0.2,
      getValues: (v) => v.devices,
    },
    {
      dimension: "os",
      targetValue: normalizeToken(context.os),
      baseCost: 1.5,
      scoreWeight: 0.2,
      getValues: (v) => v.osList,
    },
  ];

  const activeDimensions = dimensions.filter((d) => d.targetValue.length > 0);
  const totalVariants = Math.max(1, variants.length);

  const pushedPredicates: PredicatePlanStep[] = activeDimensions
    .map((dim) => {
      let matchingOrOpen = 0;
      for (let i = 0; i < variants.length; i += 1) {
        const list = dim.getValues(variants[i]);
        if (
          !list ||
          list.length === 0 ||
          listContainsNormalized(list, dim.targetValue)
        ) {
          matchingOrOpen += 1;
        }
      }
      const selectivity = Number((matchingOrOpen / totalVariants).toFixed(4));
      const estimatedCost = Number(
        (dim.baseCost * (0.5 + selectivity)).toFixed(4),
      );
      return {
        dimension: dim.dimension,
        targetValue: dim.targetValue,
        selectivity,
        estimatedCost,
      };
    })
    .sort((a, b) => {
      if (a.estimatedCost !== b.estimatedCost) {
        return a.estimatedCost - b.estimatedCost;
      }
      return a.dimension.localeCompare(b.dimension);
    });

  const dimensionByName: Record<
    "country" | "region" | "device" | "os",
    (typeof dimensions)[number]
  > = {
    country: dimensions[0],
    region: dimensions[1],
    device: dimensions[2],
    os: dimensions[3],
  };

  let remainingCardinality = variants.length;
  let estimatedPlanCost = 0;
  for (let i = 0; i < pushedPredicates.length; i += 1) {
    estimatedPlanCost +=
      pushedPredicates[i].estimatedCost * Math.max(1, remainingCardinality);
    remainingCardinality = Math.max(
      1,
      Math.ceil(remainingCardinality * pushedPredicates[i].selectivity),
    );
  }
  estimatedPlanCost = Number(estimatedPlanCost.toFixed(4));

  const candidates: PlannedVariantCandidate[] = [];
  let eligibleCount = 0;
  let prunedCount = 0;

  for (let i = 0; i < variants.length; i += 1) {
    const variant = variants[i];
    let prunedBy: "country" | "region" | "device" | "os" | null = null;
    let predicateScore = 0;
    const matchedDimensions: Array<"country" | "region" | "device" | "os"> = [];

    for (let j = 0; j < pushedPredicates.length; j += 1) {
      const step = pushedPredicates[j];
      const dim = dimensionByName[step.dimension];
      const constraintList = dim.getValues(variant);

      if (!constraintList || constraintList.length === 0) {
        predicateScore += dim.scoreWeight * 0.25;
        continue;
      }

      if (listContainsNormalized(constraintList, step.targetValue)) {
        predicateScore += dim.scoreWeight;
        matchedDimensions.push(step.dimension);
      } else {
        prunedBy = step.dimension;
        break;
      }
    }

    if (prunedBy === null) {
      eligibleCount += 1;
      candidates.push({
        variant,
        eligible: true,
        predicateScore: Number(predicateScore.toFixed(6)),
        matchedDimensions,
        prunedBy: null,
      });
    } else {
      prunedCount += 1;
      candidates.push({
        variant,
        eligible: false,
        predicateScore: 0,
        matchedDimensions,
        prunedBy,
      });
    }
  }

  return {
    pushedPredicates,
    estimatedPlanCost,
    evaluatedCount: variants.length,
    eligibleCount,
    prunedCount,
    candidates,
  };
}

/**
 * Reciprocal Rank Fusion (RRF: sum(1 / (k + rank))) combining predicate match specificity,
 * traffic weight/priority, and estimated edge latency across eligible routing candidates.
 */
export function computeReciprocalRankFusion(
  eligibleCandidates: PlannedVariantCandidate[],
  k = DEFAULT_RRF_K,
): RrfRankedCandidate[] {
  if (eligibleCandidates.length === 0) {
    return [];
  }

  const safeK = Math.max(1, Math.floor(k));

  const byPredicate = eligibleCandidates.slice().sort((a, b) => {
    if (b.predicateScore !== a.predicateScore) {
      return b.predicateScore - a.predicateScore;
    }
    return a.variant.id.localeCompare(b.variant.id);
  });

  const byWeight = eligibleCandidates.slice().sort((a, b) => {
    const prioA = a.variant.priority ?? 0;
    const prioB = b.variant.priority ?? 0;
    if (prioB !== prioA) {
      return prioB - prioA;
    }
    if (b.variant.weight !== a.variant.weight) {
      return b.variant.weight - a.variant.weight;
    }
    return a.variant.id.localeCompare(b.variant.id);
  });

  const byLatency = eligibleCandidates.slice().sort((a, b) => {
    const latA = a.variant.estimatedLatencyMs ?? 100;
    const latB = b.variant.estimatedLatencyMs ?? 100;
    if (latA !== latB) {
      return latA - latB;
    }
    return a.variant.id.localeCompare(b.variant.id);
  });

  const predicateRanks: Record<string, number> = {};
  const weightRanks: Record<string, number> = {};
  const latencyRanks: Record<string, number> = {};

  for (let i = 0; i < byPredicate.length; i += 1) {
    predicateRanks[byPredicate[i].variant.id] = i + 1;
  }
  for (let i = 0; i < byWeight.length; i += 1) {
    weightRanks[byWeight[i].variant.id] = i + 1;
  }
  for (let i = 0; i < byLatency.length; i += 1) {
    latencyRanks[byLatency[i].variant.id] = i + 1;
  }

  return eligibleCandidates
    .map((candidate) => {
      const id = candidate.variant.id;
      const predicateRank = predicateRanks[id];
      const weightRank = weightRanks[id];
      const latencyRank = latencyRanks[id];
      const rrfScore = Number(
        (
          1 / (safeK + predicateRank) +
          1 / (safeK + weightRank) +
          1 / (safeK + latencyRank)
        ).toFixed(8),
      );
      return {
        variantId: id,
        destinationUrl: candidate.variant.destinationUrl,
        weight: candidate.variant.weight,
        predicateScore: candidate.predicateScore,
        predicateRank,
        weightRank,
        latencyRank,
        rrfScore,
      };
    })
    .sort((a, b) => {
      if (b.rrfScore !== a.rrfScore) {
        return b.rrfScore - a.rrfScore;
      }
      return a.variantId.localeCompare(b.variantId);
    });
}

/**
 * Deterministic weighted A/B split assignment using SHA-256 (node:crypto).
 */
export function assignDeterministicSplit(params: {
  tenantId: string;
  ruleName: string;
  subjectKey: string;
  rankedCandidates: RrfRankedCandidate[];
  defaultUrl: string;
}): SplitAssignmentResult {
  const bucketHashSha256 = createHash("sha256")
    .update(
      `${params.tenantId}:${params.ruleName}:${params.subjectKey}`,
      "utf8",
    )
    .digest("hex");

  const hashUint32 = parseInt(bucketHashSha256.slice(0, 8), 16) >>> 0;
  const normalizedBucket = Number((hashUint32 / 0x100000000).toFixed(8));

  if (params.rankedCandidates.length === 0) {
    return {
      selectedVariantId: null,
      destinationUrl: params.defaultUrl,
      bucketHashSha256,
      normalizedBucket,
      totalWeight: 0,
      strategy: "fallback_default",
    };
  }

  const effectiveWeights = params.rankedCandidates.map((candidate) =>
    candidate.weight > 0 ? candidate.weight * (1 + candidate.rrfScore) : 0,
  );
  let totalWeight = 0;
  for (let i = 0; i < effectiveWeights.length; i += 1) {
    totalWeight += effectiveWeights[i];
  }

  const useEqualWeights = totalWeight <= 0;
  const normalizedTotal = useEqualWeights
    ? params.rankedCandidates.length
    : totalWeight;
  const targetPoint = normalizedBucket * normalizedTotal;

  let cumulative = 0;
  let selected = params.rankedCandidates[params.rankedCandidates.length - 1];
  for (let i = 0; i < params.rankedCandidates.length; i += 1) {
    const slotWeight = useEqualWeights ? 1 : effectiveWeights[i];
    cumulative += slotWeight;
    if (targetPoint < cumulative) {
      selected = params.rankedCandidates[i];
      break;
    }
  }

  return {
    selectedVariantId: selected.variantId,
    destinationUrl: selected.destinationUrl,
    bucketHashSha256,
    normalizedBucket,
    totalWeight: Number(normalizedTotal.toFixed(6)),
    strategy: "sha256_weighted_ab",
  };
}

export function evaluateF06Routing(params: {
  tenantId: string;
  ruleName: string;
  variants: F06Variant[];
  evaluationContext: F06EvaluationContext;
  defaultUrl: string;
  rrfK?: number;
}): F06RoutingDecision {
  const rrfK = params.rrfK ?? DEFAULT_RRF_K;
  const planner = planRoutingPredicates(
    params.variants,
    params.evaluationContext,
  );
  const eligible = planner.candidates.filter((c) => c.eligible);
  const rrfRankings = computeReciprocalRankFusion(eligible, rrfK);
  const subjectKey =
    params.evaluationContext.subjectKey ||
    `${params.evaluationContext.country || "any"}:${params.evaluationContext.device || "any"}:${params.evaluationContext.os || "any"}`;
  const assignment = assignDeterministicSplit({
    tenantId: params.tenantId,
    ruleName: params.ruleName,
    subjectKey,
    rankedCandidates: rrfRankings,
    defaultUrl: params.defaultUrl,
  });

  return {
    planner,
    rrfK,
    rrfRankings,
    assignment,
  };
}

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...JSON_NO_STORE_HEADERS,
      ...(extraHeaders || {}),
    },
  });
}

function readIdempotencyKey(req: Request): string | null {
  const raw =
    req.headers.get("Idempotency-Key") || req.headers.get("idempotency-key");
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 128) : null;
}

function extractStoredPayload(row: F06StateRow): StoredF06Payload {
  const raw =
    row.payloadJson && typeof row.payloadJson === "object"
      ? (row.payloadJson as Record<string, unknown>)
      : {};
  const variantsParsed = z.array(f06VariantSchema).safeParse(raw.variants);
  const contextParsed = f06EvaluationContextSchema.safeParse(
    raw.evaluationContext,
  );
  const defaultUrl =
    typeof raw.defaultUrl === "string" && raw.defaultUrl.length > 0
      ? raw.defaultUrl
      : DEFAULT_FALLBACK_URL;
  const rrfK =
    typeof raw.rrfK === "number" && Number.isFinite(raw.rrfK) && raw.rrfK >= 1
      ? Math.floor(raw.rrfK)
      : DEFAULT_RRF_K;
  const shortSlug = typeof raw.shortSlug === "string" ? raw.shortSlug : null;
  const metadata =
    raw.metadata &&
    typeof raw.metadata === "object" &&
    !Array.isArray(raw.metadata)
      ? (raw.metadata as Record<string, unknown>)
      : {};

  const variants = variantsParsed.success ? variantsParsed.data : [];
  const evaluationContext = contextParsed.success ? contextParsed.data : {};
  const routingDecision = evaluateF06Routing({
    tenantId: row.tenantId,
    ruleName: row.ruleName,
    variants,
    evaluationContext,
    defaultUrl,
    rrfK,
  });

  return {
    shortSlug,
    defaultUrl,
    rrfK,
    variants,
    evaluationContext,
    routingDecision,
    metadata,
  };
}

function parseJsonBody(
  req: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  return req
    .json()
    .then((data) => ({ ok: true as const, data }))
    .catch(() => ({
      ok: false as const,
      response: jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      ),
    }));
}

function buildQueryEvaluationContext(url: URL): F06EvaluationContext | null {
  const country = url.searchParams.get("country") || undefined;
  const region = url.searchParams.get("region") || undefined;
  const device = url.searchParams.get("device") || undefined;
  const os = url.searchParams.get("os") || undefined;
  const subjectKey = url.searchParams.get("subjectKey") || undefined;

  if (!country && !region && !device && !os && !subjectKey) {
    return null;
  }

  const parsed = f06EvaluationContextSchema.safeParse({
    country,
    region,
    device,
    os,
    subjectKey,
  });
  return parsed.success ? parsed.data : null;
}

export interface F06RouteHandlers {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  PATCH: (req: Request) => Promise<Response>;
  DELETE: (req: Request) => Promise<Response>;
}

export function createF06Handlers(
  runtimeProvider: () => R29Batch2Runtime = () => getR29Batch2Runtime(),
): F06RouteHandlers {
  async function GET(req: Request): Promise<Response> {
    const startedAt = Date.now();
    const runtime = runtimeProvider();
    const requestedTenantId = extractBatch2TenantId(req);

    const auth = await authorizeBatch2Request({
      req,
      requestedTenantId,
      requiredAction: "read",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { principal } = auth;
    try {
      const url = new URL(req.url);
      const id = (url.searchParams.get("id") || "").trim();
      const rawLimit = Number(url.searchParams.get("limit") || "50");
      const limit = Number.isFinite(rawLimit)
        ? Math.min(200, Math.max(1, Math.floor(rawLimit)))
        : 50;
      const queryContext = buildQueryEvaluationContext(url);

      let items: F06StateRow[];
      if (id.length > 0) {
        const found = await runtime.repos.f06.findById(principal.tenantId, id);
        if (!found) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message:
                  "Geo/Device/A-B routing rule not found in tenant scope.",
              },
            },
            404,
          );
        }
        items = [found];
      } else {
        items = await runtime.repos.f06.listByTenant(principal.tenantId, limit);
      }

      const evaluations = queryContext
        ? items.map((row) => {
            const stored = extractStoredPayload(row);
            return {
              ruleId: row.id,
              ruleName: row.ruleName,
              decision: evaluateF06Routing({
                tenantId: principal.tenantId,
                ruleName: row.ruleName,
                variants: stored.variants,
                evaluationContext: queryContext,
                defaultUrl: stored.defaultUrl,
                rrfK: stored.rrfK,
              }),
            };
          })
        : undefined;

      const latencyMs = Math.max(0, Date.now() - startedAt);
      const auditChecksum = sha256Canonical({
        featureCode: F06_FEATURE_CODE,
        action: "READ",
        tenantId: principal.tenantId,
        itemIds: items.map((row) => row.id),
      });

      const cloudEvent: CloudEventEnvelope<Record<string, unknown>> =
        buildCloudEventEnvelope({
          type: F06_EVENT_TYPE,
          source: F06_ROUTE_KEY,
          subject: id || `tenant:${principal.tenantId}`,
          tenantId: principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            action: "READ",
            count: items.length,
            auditChecksum,
          },
        });

      runtime.circuitBreaker.recordSuccess(principal.tenantId);

      return jsonResponse(
        {
          feature: F06_FEATURE_CODE,
          items,
          count: items.length,
          ...(evaluations ? { evaluations } : {}),
          cloudEvent,
          auditChecksum,
          latencyMs,
        },
        200,
      );
    } catch (error) {
      runtime.circuitBreaker.recordFailure(principal.tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message:
              error instanceof Error
                ? error.message
                : "Failed to read Geo/Device/A-B routing rules.",
          },
        },
        500,
      );
    }
  }

  async function POST(req: Request): Promise<Response> {
    const startedAt = Date.now();
    const runtime = runtimeProvider();

    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const parsed = f06CreateSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid Geo/Device/A-B routing payload.",
            details: parsed.error.issues,
          },
        },
        400,
      );
    }

    const input = parsed.data;
    const requestedTenantId = extractBatch2TenantId(
      req,
      input.workspaceId || input.tenantId,
    );

    const auth = await authorizeBatch2Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { principal } = auth;
    const idempotencyKey = readIdempotencyKey(req);
    const requestHash = sha256Canonical({
      method: "POST",
      tenantId: principal.tenantId,
      input,
    });

    try {
      if (idempotencyKey) {
        const existingIdemp = await runtime.repos.idempotency.find(
          principal.tenantId,
          F06_ROUTE_KEY,
          idempotencyKey,
        );
        if (existingIdemp) {
          if (existingIdemp.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message:
                    "Idempotency-Key was already used with a different request payload.",
                },
              },
              409,
            );
          }
          runtime.circuitBreaker.recordSuccess(principal.tenantId);
          return jsonResponse(
            existingIdemp.responseJson,
            existingIdemp.responseCode,
            { "X-Idempotency-Replayed": "true" },
          );
        }
      }

      const variants = input.variants ?? [];
      const defaultUrl =
        input.defaultUrl ||
        (variants.length > 0
          ? variants[0].destinationUrl
          : DEFAULT_FALLBACK_URL);
      const rrfK = input.rrfK ?? DEFAULT_RRF_K;
      const evaluationContext = input.evaluationContext ?? {};
      const status = input.status ?? "ACTIVE";

      const routingDecision = evaluateF06Routing({
        tenantId: principal.tenantId,
        ruleName: input.ruleName,
        variants,
        evaluationContext,
        defaultUrl,
        rrfK,
      });

      const payloadJson: StoredF06Payload = {
        shortSlug: input.shortSlug ?? null,
        defaultUrl,
        rrfK,
        variants,
        evaluationContext,
        routingDecision,
        metadata: input.metadata ?? {},
      };

      const latencyMs = Math.max(0, Date.now() - startedAt);
      const auditChecksum = sha256Canonical({
        featureCode: F06_FEATURE_CODE,
        action: "CREATE",
        tenantId: principal.tenantId,
        ruleName: input.ruleName,
        status,
        payloadJson,
      });

      const item = await runtime.repos.f06.create({
        tenantId: principal.tenantId,
        idempotencyKey: idempotencyKey ?? null,
        ruleName: input.ruleName,
        status,
        payloadJson,
        auditChecksum,
        lastLatencyMs: latencyMs,
        version: 1,
        createdBy: principal.actorId,
        updatedBy: principal.actorId,
      });

      const auditEntry = await runtime.repos.auditLedger.append({
        tenantId: principal.tenantId,
        featureCode: F06_FEATURE_CODE,
        entityId: item.id,
        actorId: principal.actorId,
        action: "CREATE",
        amountCents: 0,
        payload: {
          ruleName: item.ruleName,
          status: item.status,
          version: item.version,
          selectedVariantId: routingDecision.assignment.selectedVariantId,
          auditChecksum,
        },
      });

      const cloudEvent: CloudEventEnvelope<Record<string, unknown>> =
        buildCloudEventEnvelope({
          type: F06_EVENT_TYPE,
          source: F06_ROUTE_KEY,
          subject: item.id,
          tenantId: principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            action: "CREATE",
            ruleId: item.id,
            ruleName: item.ruleName,
            version: item.version,
            routingDecision,
            auditChecksum,
            auditLedgerHash: auditEntry.entryHash,
          },
        });

      const finalLatencyMs = Math.max(0, Date.now() - startedAt);
      const responseBody = {
        feature: F06_FEATURE_CODE,
        item,
        routingDecision,
        cloudEvent,
        auditChecksum,
        auditLedgerHash: auditEntry.entryHash,
        latencyMs: finalLatencyMs,
      };

      if (idempotencyKey) {
        await runtime.repos.idempotency.save({
          tenantId: principal.tenantId,
          routeKey: F06_ROUTE_KEY,
          idempKey: idempotencyKey,
          requestHash,
          responseCode: 201,
          responseJson: responseBody,
        });
      }

      runtime.circuitBreaker.recordSuccess(principal.tenantId);
      return jsonResponse(responseBody, 201);
    } catch (error) {
      runtime.circuitBreaker.recordFailure(principal.tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message:
              error instanceof Error
                ? error.message
                : "Failed to create Geo/Device/A-B routing rule.",
          },
        },
        500,
      );
    }
  }

  async function PATCH(req: Request): Promise<Response> {
    const startedAt = Date.now();
    const runtime = runtimeProvider();

    const bodyResult = await parseJsonBody(req);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const parsed = f06UpdateSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid Geo/Device/A-B routing update payload.",
            details: parsed.error.issues,
          },
        },
        400,
      );
    }

    const input = parsed.data;
    const requestedTenantId = extractBatch2TenantId(
      req,
      input.workspaceId || input.tenantId,
    );

    const auth = await authorizeBatch2Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { principal } = auth;
    const idempotencyKey = readIdempotencyKey(req);
    const requestHash = sha256Canonical({
      method: "PATCH",
      tenantId: principal.tenantId,
      input,
    });

    try {
      if (idempotencyKey) {
        const existingIdemp = await runtime.repos.idempotency.find(
          principal.tenantId,
          F06_ROUTE_KEY,
          idempotencyKey,
        );
        if (existingIdemp) {
          if (existingIdemp.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message:
                    "Idempotency-Key was already used with a different request payload.",
                },
              },
              409,
            );
          }
          runtime.circuitBreaker.recordSuccess(principal.tenantId);
          return jsonResponse(
            existingIdemp.responseJson,
            existingIdemp.responseCode,
            { "X-Idempotency-Replayed": "true" },
          );
        }
      }

      const existing = await runtime.repos.f06.findById(
        principal.tenantId,
        input.id,
      );
      if (!existing) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Geo/Device/A-B routing rule not found in tenant scope.",
            },
          },
          404,
        );
      }

      if (existing.version !== input.expectedVersion) {
        return jsonResponse(
          {
            error: {
              code: "OPTIMISTIC_LOCK_CONFLICT",
              message: `Version conflict: expected ${input.expectedVersion}, actual ${existing.version}.`,
            },
          },
          409,
        );
      }

      const priorPayload = extractStoredPayload(existing);
      const nextRuleName = input.ruleName ?? existing.ruleName;
      const nextStatus = input.status ?? existing.status;
      const nextVariants = input.variants ?? priorPayload.variants;
      const nextDefaultUrl = input.defaultUrl ?? priorPayload.defaultUrl;
      const nextRrfK = input.rrfK ?? priorPayload.rrfK;
      const nextShortSlug =
        input.shortSlug !== undefined
          ? input.shortSlug
          : priorPayload.shortSlug;
      const nextEvaluationContext =
        input.evaluationContext ?? priorPayload.evaluationContext;
      const nextMetadata = input.metadata ?? priorPayload.metadata;

      const routingDecision = evaluateF06Routing({
        tenantId: principal.tenantId,
        ruleName: nextRuleName,
        variants: nextVariants,
        evaluationContext: nextEvaluationContext,
        defaultUrl: nextDefaultUrl,
        rrfK: nextRrfK,
      });

      const payloadJson: StoredF06Payload = {
        shortSlug: nextShortSlug,
        defaultUrl: nextDefaultUrl,
        rrfK: nextRrfK,
        variants: nextVariants,
        evaluationContext: nextEvaluationContext,
        routingDecision,
        metadata: nextMetadata,
      };

      const latencyMs = Math.max(0, Date.now() - startedAt);
      const auditChecksum = sha256Canonical({
        featureCode: F06_FEATURE_CODE,
        action: "UPDATE",
        tenantId: principal.tenantId,
        id: existing.id,
        expectedVersion: input.expectedVersion,
        ruleName: nextRuleName,
        status: nextStatus,
        payloadJson,
      });

      const item = await runtime.repos.f06.updateOptimistic({
        tenantId: principal.tenantId,
        id: input.id,
        expectedVersion: input.expectedVersion,
        data: {
          ruleName: nextRuleName,
          status: nextStatus,
          payloadJson,
          auditChecksum,
          lastLatencyMs: latencyMs,
          updatedBy: principal.actorId,
        },
      });

      const auditEntry = await runtime.repos.auditLedger.append({
        tenantId: principal.tenantId,
        featureCode: F06_FEATURE_CODE,
        entityId: item.id,
        actorId: principal.actorId,
        action: "UPDATE",
        amountCents: 0,
        payload: {
          ruleName: item.ruleName,
          status: item.status,
          version: item.version,
          selectedVariantId: routingDecision.assignment.selectedVariantId,
          auditChecksum,
        },
      });

      const cloudEvent: CloudEventEnvelope<Record<string, unknown>> =
        buildCloudEventEnvelope({
          type: F06_EVENT_TYPE,
          source: F06_ROUTE_KEY,
          subject: item.id,
          tenantId: principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            action: "UPDATE",
            ruleId: item.id,
            ruleName: item.ruleName,
            version: item.version,
            routingDecision,
            auditChecksum,
            auditLedgerHash: auditEntry.entryHash,
          },
        });

      const finalLatencyMs = Math.max(0, Date.now() - startedAt);
      const responseBody = {
        feature: F06_FEATURE_CODE,
        item,
        routingDecision,
        cloudEvent,
        auditChecksum,
        auditLedgerHash: auditEntry.entryHash,
        latencyMs: finalLatencyMs,
      };

      if (idempotencyKey) {
        await runtime.repos.idempotency.save({
          tenantId: principal.tenantId,
          routeKey: F06_ROUTE_KEY,
          idempKey: idempotencyKey,
          requestHash,
          responseCode: 200,
          responseJson: responseBody,
        });
      }

      runtime.circuitBreaker.recordSuccess(principal.tenantId);
      return jsonResponse(responseBody, 200);
    } catch (error) {
      if (error instanceof OptimisticLockConflictError) {
        return jsonResponse(
          {
            error: {
              code: "OPTIMISTIC_LOCK_CONFLICT",
              message: error.message,
            },
          },
          409,
        );
      }
      if (error instanceof EntityNotFoundError) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: error.message,
            },
          },
          404,
        );
      }
      runtime.circuitBreaker.recordFailure(principal.tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message:
              error instanceof Error
                ? error.message
                : "Failed to update Geo/Device/A-B routing rule.",
          },
        },
        500,
      );
    }
  }

  async function DELETE(req: Request): Promise<Response> {
    const startedAt = Date.now();
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    let bodyTenantId: string | undefined;
    let id = (url.searchParams.get("id") || "").trim();

    if (!id) {
      try {
        const rawBody = (await req.json()) as Record<string, unknown>;
        if (rawBody && typeof rawBody === "object") {
          if (typeof rawBody.id === "string") {
            id = rawBody.id.trim();
          }
          if (typeof rawBody.workspaceId === "string") {
            bodyTenantId = rawBody.workspaceId;
          } else if (typeof rawBody.tenantId === "string") {
            bodyTenantId = rawBody.tenantId;
          }
        }
      } catch {
        // Optional JSON body on DELETE
      }
    }

    const requestedTenantId = extractBatch2TenantId(req, bodyTenantId);
    const auth = await authorizeBatch2Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    if (!id) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "A rule id is required for deletion.",
          },
        },
        400,
      );
    }

    const { principal } = auth;

    try {
      const deleted = await runtime.repos.f06.deleteById(
        principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Geo/Device/A-B routing rule not found in tenant scope.",
            },
          },
          404,
        );
      }

      const auditChecksum = sha256Canonical({
        featureCode: F06_FEATURE_CODE,
        action: "DELETE",
        tenantId: principal.tenantId,
        id,
      });

      const auditEntry = await runtime.repos.auditLedger.append({
        tenantId: principal.tenantId,
        featureCode: F06_FEATURE_CODE,
        entityId: id,
        actorId: principal.actorId,
        action: "DELETE",
        amountCents: 0,
        payload: {
          id,
          deleted: true,
          auditChecksum,
        },
      });

      const cloudEvent: CloudEventEnvelope<Record<string, unknown>> =
        buildCloudEventEnvelope({
          type: F06_EVENT_TYPE,
          source: F06_ROUTE_KEY,
          subject: id,
          tenantId: principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            action: "DELETE",
            ruleId: id,
            deleted: true,
            auditChecksum,
            auditLedgerHash: auditEntry.entryHash,
          },
        });

      const latencyMs = Math.max(0, Date.now() - startedAt);
      runtime.circuitBreaker.recordSuccess(principal.tenantId);

      return jsonResponse(
        {
          feature: F06_FEATURE_CODE,
          deleted: true,
          id,
          cloudEvent,
          auditChecksum,
          auditLedgerHash: auditEntry.entryHash,
          latencyMs,
        },
        200,
      );
    } catch (error) {
      runtime.circuitBreaker.recordFailure(principal.tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message:
              error instanceof Error
                ? error.message
                : "Failed to delete Geo/Device/A-B routing rule.",
          },
        },
        500,
      );
    }
  }

  return { GET, POST, PATCH, DELETE };
}
