import { z } from "zod";
import {
  authorizeBatch2Request,
  extractBatch2TenantId,
  getR29Batch2Runtime,
  type R29Batch2Runtime,
} from "../../batch2/composition-root";
import type { F07StateRow } from "../../batch2/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "../../shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
  type CloudEventEnvelope,
} from "../../shared/resilience";

export const F07_FEATURE_CODE = "R29-F07";
export const F07_ROUTE_KEY =
  "/api/v2/bitlishortener/bot-click-fraud-filtering-engine";
export const F07_EVENT_TYPE =
  "com.meridian.r29.bot_click_fraud_filtering_engine.v1";

export type BotClickVerdict = "allow" | "challenge" | "block";

export const botClickSignalsSchema = z.object({
  userAgent: z.string().max(1024).optional(),
  asn: z.number().int().nonnegative().optional(),
  asnOrg: z.string().max(256).optional(),
  isDatacenterIp: z.boolean().optional(),
  clicksPerMinute: z.number().nonnegative().optional(),
  velocityThresholdPerMinute: z.number().positive().optional(),
  acceptLanguage: z.string().max(256).optional(),
  referer: z.string().max(2048).optional(),
  headlessSignals: z.array(z.string().min(1).max(64)).max(32).optional(),
});

export const botClickThresholdsSchema = z.object({
  challengeMinScore: z.number().int().min(1).max(99).default(35),
  blockMinScore: z.number().int().min(2).max(100).default(70),
  maxClicksPerMinute: z.number().positive().default(30),
});

export const botClickRetryPolicySchema = z.object({
  baseDelayMs: z.number().int().min(50).max(30_000).default(250),
  maxDelayMs: z.number().int().min(100).max(120_000).default(10_000),
  maxAttempts: z.number().int().min(1).max(8).default(4),
});

export const f07CreateSchema = z.object({
  tenantId: z.string().min(1).max(128).optional(),
  workspaceId: z.string().min(1).max(128).optional(),
  policyName: z.string().min(1).max(160),
  status: z
    .enum(["active", "paused", "monitoring", "archived"])
    .default("active"),
  signals: botClickSignalsSchema.optional(),
  thresholds: botClickThresholdsSchema.partial().optional(),
  retryPolicy: botClickRetryPolicySchema.partial().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f07UpdateSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  tenantId: z.string().min(1).max(128).optional(),
  workspaceId: z.string().min(1).max(128).optional(),
  expectedVersion: z.number().int().positive(),
  policyName: z.string().min(1).max(160).optional(),
  status: z.enum(["active", "paused", "monitoring", "archived"]).optional(),
  signals: botClickSignalsSchema.optional(),
  thresholds: botClickThresholdsSchema.partial().optional(),
  retryPolicy: botClickRetryPolicySchema.partial().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type BotClickSignalsInput = z.infer<typeof botClickSignalsSchema>;
export type BotClickThresholds = z.infer<typeof botClickThresholdsSchema>;
export type BotClickRetryPolicy = z.infer<typeof botClickRetryPolicySchema>;
export type F07CreateInput = z.infer<typeof f07CreateSchema>;
export type F07UpdateInput = z.infer<typeof f07UpdateSchema>;

export interface BotClickRiskEvaluation {
  riskScore: number;
  verdict: BotClickVerdict;
  reasons: string[];
  breakdown: {
    userAgentScore: number;
    datacenterAsnScore: number;
    velocityScore: number;
    headerHeuristicScore: number;
  };
  evaluatedAt: string;
}

const KNOWN_BOT_USER_AGENT_PATTERNS: ReadonlyArray<{
  label: string;
  pattern: RegExp;
  weight: number;
}> = [
  {
    label: "headless_browser",
    pattern: /headlesschrome|phantomjs|slimerjs/i,
    weight: 45,
  },
  {
    label: "browser_automation",
    pattern: /selenium|webdriver|playwright|puppeteer/i,
    weight: 45,
  },
  {
    label: "scripted_http_client",
    pattern:
      /python-requests|python-urllib|curl\/|wget\/|go-http-client|scrapy|httpclient|axios\/|node-fetch|libwww-perl/i,
    weight: 40,
  },
  {
    label: "crawler_bot_signature",
    pattern:
      /\bbot\b|crawler|spider|bytespider|ahrefs|semrush|mj12bot|dotbot|petalbot|gptbot/i,
    weight: 35,
  },
];

const KNOWN_DATACENTER_ASNS: ReadonlyArray<number> = [
  8075, // Microsoft Azure
  14061, // DigitalOcean
  14618, // Amazon AWS
  15169, // Google Cloud
  16276, // OVH
  16509, // Amazon AWS
  20473, // Vultr / Choopa
  24940, // Hetzner
  31898, // Oracle Cloud
  396982, // Google Cloud
  45102, // Alibaba Cloud
  63949, // Linode / Akamai
];

const DATACENTER_ORG_PATTERN =
  /amazon|aws|google cloud|microsoft|azure|digitalocean|ovh|hetzner|vultr|linode|akamai|oracle cloud|alibaba|datacenter|hosting|colocation|vps/i;

export function resolveThresholds(
  partial?: Partial<BotClickThresholds>,
): BotClickThresholds {
  const challengeMinScore = Math.max(
    1,
    Math.min(99, partial?.challengeMinScore ?? 35),
  );
  const blockMinScore = Math.max(
    challengeMinScore + 1,
    Math.min(100, partial?.blockMinScore ?? 70),
  );
  const maxClicksPerMinute =
    partial?.maxClicksPerMinute && partial.maxClicksPerMinute > 0
      ? partial.maxClicksPerMinute
      : 30;

  return {
    challengeMinScore,
    blockMinScore,
    maxClicksPerMinute,
  };
}

export function resolveRetryPolicy(
  partial?: Partial<BotClickRetryPolicy>,
): BotClickRetryPolicy {
  const baseDelayMs = Math.max(
    50,
    Math.min(30_000, partial?.baseDelayMs ?? 250),
  );
  const maxDelayMs = Math.max(
    baseDelayMs,
    Math.min(120_000, partial?.maxDelayMs ?? 10_000),
  );
  const maxAttempts = Math.max(1, Math.min(8, partial?.maxAttempts ?? 4));
  return {
    baseDelayMs,
    maxDelayMs,
    maxAttempts,
  };
}

export function computeJitterBackoffMs(params: {
  attempt: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  seed?: string;
}): number {
  const attempt = Math.max(0, Math.floor(params.attempt));
  const baseDelayMs = Math.max(50, params.baseDelayMs ?? 250);
  const maxDelayMs = Math.max(baseDelayMs, params.maxDelayMs ?? 10_000);
  const exponentialCap = Math.min(
    maxDelayMs,
    baseDelayMs * Math.pow(2, attempt),
  );

  const digestHex = sha256Canonical({
    seed: params.seed ?? F07_FEATURE_CODE,
    attempt,
    baseDelayMs,
    maxDelayMs,
  });
  const uint32 = parseInt(digestHex.slice(0, 8), 16);
  const fraction = Number.isFinite(uint32) ? uint32 / 0xffffffff : 0.5;

  // Deterministic equal-jitter backoff in [0.5 * exponentialCap, exponentialCap]
  const jittered = exponentialCap * (0.5 + 0.5 * fraction);
  return Math.max(1, Math.min(maxDelayMs, Math.round(jittered)));
}

export function buildJitterBackoffSchedule(params: {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  seed?: string;
}): number[] {
  const policy = resolveRetryPolicy({
    maxAttempts: params.maxAttempts,
    baseDelayMs: params.baseDelayMs,
    maxDelayMs: params.maxDelayMs,
  });
  const schedule: number[] = [];
  for (let attempt = 0; attempt < policy.maxAttempts; attempt += 1) {
    schedule.push(
      computeJitterBackoffMs({
        attempt,
        baseDelayMs: policy.baseDelayMs,
        maxDelayMs: policy.maxDelayMs,
        seed: params.seed,
      }),
    );
  }
  return schedule;
}

export function evaluateBotClickRisk(
  signals: BotClickSignalsInput = {},
  partialThresholds?: Partial<BotClickThresholds>,
  now: Date = new Date(),
): BotClickRiskEvaluation {
  const thresholds = resolveThresholds(partialThresholds);
  const reasons: string[] = [];

  let userAgentScore = 0;
  const ua = (signals.userAgent ?? "").trim();
  if (ua.length === 0) {
    userAgentScore += 25;
    reasons.push("missing_user_agent");
  } else {
    if (ua.length < 12) {
      userAgentScore += 15;
      reasons.push("abnormally_short_user_agent");
    }
    for (let i = 0; i < KNOWN_BOT_USER_AGENT_PATTERNS.length; i += 1) {
      const entry = KNOWN_BOT_USER_AGENT_PATTERNS[i];
      if (entry.pattern.test(ua)) {
        userAgentScore = Math.max(userAgentScore, entry.weight);
        reasons.push(`ua_signature:${entry.label}`);
      }
    }
  }

  if (signals.headlessSignals && signals.headlessSignals.length > 0) {
    const headlessBoost = Math.min(30, signals.headlessSignals.length * 10);
    userAgentScore = Math.min(55, userAgentScore + headlessBoost);
    reasons.push(`headless_signals:${signals.headlessSignals.length}`);
  }

  let datacenterAsnScore = 0;
  if (signals.isDatacenterIp === true) {
    datacenterAsnScore += 25;
    reasons.push("datacenter_ip_flag");
  }
  if (
    typeof signals.asn === "number" &&
    KNOWN_DATACENTER_ASNS.indexOf(signals.asn) !== -1
  ) {
    datacenterAsnScore = Math.max(datacenterAsnScore, 25);
    reasons.push(`datacenter_asn:${signals.asn}`);
  }
  if (signals.asnOrg && DATACENTER_ORG_PATTERN.test(signals.asnOrg)) {
    datacenterAsnScore = Math.max(datacenterAsnScore, 20);
    reasons.push("datacenter_asn_org");
  }

  let velocityScore = 0;
  const velocityThreshold =
    signals.velocityThresholdPerMinute ?? thresholds.maxClicksPerMinute;
  const clicksPerMinute = signals.clicksPerMinute ?? 0;
  if (clicksPerMinute >= velocityThreshold * 3) {
    velocityScore = 35;
    reasons.push("click_velocity_extreme");
  } else if (clicksPerMinute >= velocityThreshold * 1.5) {
    velocityScore = 25;
    reasons.push("click_velocity_high");
  } else if (clicksPerMinute >= velocityThreshold) {
    velocityScore = 15;
    reasons.push("click_velocity_elevated");
  } else if (
    clicksPerMinute >= velocityThreshold * 0.75 &&
    clicksPerMinute > 0
  ) {
    velocityScore = 8;
    reasons.push("click_velocity_approaching_limit");
  }

  let headerHeuristicScore = 0;
  const hasAcceptLanguage =
    typeof signals.acceptLanguage === "string" &&
    signals.acceptLanguage.trim().length > 0;
  const hasReferer =
    typeof signals.referer === "string" && signals.referer.trim().length > 0;

  if (!hasAcceptLanguage) {
    headerHeuristicScore += 12;
    reasons.push("missing_accept_language");
  }
  if (!hasReferer) {
    headerHeuristicScore += 8;
    reasons.push("missing_referer");
  }

  const rawScore =
    userAgentScore + datacenterAsnScore + velocityScore + headerHeuristicScore;
  const riskScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  let verdict: BotClickVerdict = "allow";
  if (riskScore >= thresholds.blockMinScore) {
    verdict = "block";
  } else if (riskScore >= thresholds.challengeMinScore) {
    verdict = "challenge";
  }

  return {
    riskScore,
    verdict,
    reasons,
    breakdown: {
      userAgentScore,
      datacenterAsnScore,
      velocityScore,
      headerHeuristicScore,
    },
    evaluatedAt: now.toISOString(),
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
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...(extraHeaders ?? {}),
    },
  });
}

async function safeParseJsonBody(
  req: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const text = await req.text();
    if (!text.trim()) {
      return { ok: true, data: {} };
    }
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      ),
    };
  }
}

function extractStoredPayloadParts(payloadJson: unknown): {
  signals: BotClickSignalsInput;
  thresholds: BotClickThresholds;
  retryPolicy: BotClickRetryPolicy;
  metadata: Record<string, unknown>;
} {
  const record =
    payloadJson &&
    typeof payloadJson === "object" &&
    !Array.isArray(payloadJson)
      ? (payloadJson as Record<string, unknown>)
      : {};
  const parsedSignals = botClickSignalsSchema.safeParse(record.signals);
  const parsedThresholds = botClickThresholdsSchema
    .partial()
    .safeParse(record.thresholds);
  const parsedRetry = botClickRetryPolicySchema
    .partial()
    .safeParse(record.retryPolicy);
  const metadata =
    record.metadata &&
    typeof record.metadata === "object" &&
    !Array.isArray(record.metadata)
      ? (record.metadata as Record<string, unknown>)
      : {};

  return {
    signals: parsedSignals.success ? parsedSignals.data : {},
    thresholds: resolveThresholds(
      parsedThresholds.success ? parsedThresholds.data : undefined,
    ),
    retryPolicy: resolveRetryPolicy(
      parsedRetry.success ? parsedRetry.data : undefined,
    ),
    metadata,
  };
}

export interface F07MutationResponse {
  item: F07StateRow;
  evaluation: BotClickRiskEvaluation;
  retryBackoffScheduleMs: number[];
  auditChecksum: string;
  ledgerEntryHash: string;
  event: CloudEventEnvelope<Record<string, unknown>>;
}

export interface F07Handlers {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  PATCH: (req: Request) => Promise<Response>;
  DELETE: (req: Request) => Promise<Response>;
}

export function createF07Handlers(
  runtimeProvider: () => R29Batch2Runtime = () => getR29Batch2Runtime(),
): F07Handlers {
  const GET = async (req: Request): Promise<Response> => {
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

    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim() ?? "";
    const limitParam = Number(url.searchParams.get("limit") ?? "50");
    const limit =
      Number.isFinite(limitParam) && limitParam > 0
        ? Math.min(200, Math.floor(limitParam))
        : 50;

    try {
      if (id) {
        const item = await runtime.repos.f07.findById(
          auth.principal.tenantId,
          id,
        );
        if (!item) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Bot-click filtering policy not found.",
              },
            },
            404,
          );
        }
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            featureCode: F07_FEATURE_CODE,
            routeKey: F07_ROUTE_KEY,
            item,
            items: [item],
          },
          200,
        );
      }

      const items = await runtime.repos.f07.listByTenant(
        auth.principal.tenantId,
        limit,
      );
      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse(
        {
          featureCode: F07_FEATURE_CODE,
          routeKey: F07_ROUTE_KEY,
          items,
          count: items.length,
        },
        200,
      );
    } catch {
      runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Failed to retrieve bot-click filtering policies.",
          },
        },
        500,
      );
    }
  };

  const POST = async (req: Request): Promise<Response> => {
    const runtime = runtimeProvider();
    const parsedJson = await safeParseJsonBody(req);
    if (!parsedJson.ok) {
      return parsedJson.response;
    }

    const parsed = f07CreateSchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid bot-click filtering policy payload.",
            issues: parsed.error.issues,
          },
        },
        400,
      );
    }

    const input = parsed.data;
    const requestedTenantId = extractBatch2TenantId(
      req,
      input.tenantId ?? input.workspaceId,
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

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const idempKey = req.headers.get("idempotency-key")?.trim() ?? "";
    const requestHash = sha256Canonical({
      method: "POST",
      routeKey: F07_ROUTE_KEY,
      tenantId,
      input,
    });

    try {
      if (idempKey) {
        const existingIdemp = await runtime.repos.idempotency.find(
          tenantId,
          F07_ROUTE_KEY,
          idempKey,
        );
        if (existingIdemp) {
          if (existingIdemp.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_KEY_CONFLICT",
                  message:
                    "Idempotency-Key was already used with a different request payload.",
                },
              },
              409,
            );
          }
          runtime.circuitBreaker.recordSuccess(tenantId);
          return jsonResponse(
            existingIdemp.responseJson,
            existingIdemp.responseCode,
            { "X-Idempotent-Replay": "true" },
          );
        }
      }

      const signals = input.signals ?? {};
      const thresholds = resolveThresholds(input.thresholds);
      const retryPolicy = resolveRetryPolicy(input.retryPolicy);
      const evaluation = evaluateBotClickRisk(signals, thresholds);
      const retryBackoffScheduleMs = buildJitterBackoffSchedule({
        maxAttempts: retryPolicy.maxAttempts,
        baseDelayMs: retryPolicy.baseDelayMs,
        maxDelayMs: retryPolicy.maxDelayMs,
        seed: `${tenantId}:${input.policyName}`,
      });

      const blockedCount = evaluation.verdict === "block" ? 1 : 0;
      const payloadJson = {
        signals,
        thresholds,
        retryPolicy,
        evaluation,
        retryBackoffScheduleMs,
        metadata: input.metadata ?? {},
      };

      const auditChecksum = sha256Canonical({
        tenantId,
        featureCode: F07_FEATURE_CODE,
        policyName: input.policyName,
        status: input.status,
        blockedCount,
        payloadJson,
      });

      const created = await runtime.repos.f07.create({
        tenantId,
        idempotencyKey: idempKey || null,
        policyName: input.policyName,
        status: input.status,
        payloadJson,
        auditChecksum,
        blockedCount,
        version: 1,
        createdBy: actorId,
        updatedBy: actorId,
      });

      const ledgerEntry = await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: F07_FEATURE_CODE,
        entityId: created.id,
        actorId,
        action: "CREATE_BOT_FILTER_POLICY",
        amountCents: 0,
        payload: {
          policyName: created.policyName,
          status: created.status,
          riskScore: evaluation.riskScore,
          verdict: evaluation.verdict,
          blockedCount: created.blockedCount,
          auditChecksum,
        },
      });

      const event = buildCloudEventEnvelope<Record<string, unknown>>({
        type: F07_EVENT_TYPE,
        source: F07_ROUTE_KEY,
        subject: created.id,
        tenantId,
        signingSecret: runtime.signingSecret,
        data: {
          action: "created",
          item: created,
          evaluation,
          retryBackoffScheduleMs,
          auditChecksum,
          ledgerEntryHash: ledgerEntry.entryHash,
        },
      });

      const responseBody: F07MutationResponse = {
        item: created,
        evaluation,
        retryBackoffScheduleMs,
        auditChecksum,
        ledgerEntryHash: ledgerEntry.entryHash,
        event,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: F07_ROUTE_KEY,
          idempKey,
          requestHash,
          responseCode: 201,
          responseJson: responseBody,
        });
      }

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse(responseBody, 201);
    } catch {
      runtime.circuitBreaker.recordFailure(tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Failed to create bot-click filtering policy.",
          },
        },
        500,
      );
    }
  };

  const PATCH = async (req: Request): Promise<Response> => {
    const runtime = runtimeProvider();
    const parsedJson = await safeParseJsonBody(req);
    if (!parsedJson.ok) {
      return parsedJson.response;
    }

    const parsed = f07UpdateSchema.safeParse(parsedJson.data);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid bot-click filtering policy update payload.",
            issues: parsed.error.issues,
          },
        },
        400,
      );
    }

    const input = parsed.data;
    const url = new URL(req.url);
    const id = (input.id ?? url.searchParams.get("id") ?? "").trim();
    if (!id) {
      return jsonResponse(
        {
          error: {
            code: "MISSING_ID",
            message: "Policy id is required for PATCH updates.",
          },
        },
        400,
      );
    }

    const requestedTenantId = extractBatch2TenantId(
      req,
      input.tenantId ?? input.workspaceId,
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

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;
    const idempKey = req.headers.get("idempotency-key")?.trim() ?? "";
    const requestHash = sha256Canonical({
      method: "PATCH",
      routeKey: F07_ROUTE_KEY,
      tenantId,
      id,
      input,
    });

    try {
      if (idempKey) {
        const existingIdemp = await runtime.repos.idempotency.find(
          tenantId,
          F07_ROUTE_KEY,
          idempKey,
        );
        if (existingIdemp) {
          if (existingIdemp.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_KEY_CONFLICT",
                  message:
                    "Idempotency-Key was already used with a different request payload.",
                },
              },
              409,
            );
          }
          runtime.circuitBreaker.recordSuccess(tenantId);
          return jsonResponse(
            existingIdemp.responseJson,
            existingIdemp.responseCode,
            { "X-Idempotent-Replay": "true" },
          );
        }
      }

      const existing = await runtime.repos.f07.findById(tenantId, id);
      if (!existing) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Bot-click filtering policy not found.",
            },
          },
          404,
        );
      }

      const priorParts = extractStoredPayloadParts(existing.payloadJson);
      const nextPolicyName = input.policyName ?? existing.policyName;
      const nextStatus = input.status ?? existing.status;
      const nextSignals = input.signals ?? priorParts.signals;
      const nextThresholds = resolveThresholds({
        ...priorParts.thresholds,
        ...(input.thresholds ?? {}),
      });
      const nextRetryPolicy = resolveRetryPolicy({
        ...priorParts.retryPolicy,
        ...(input.retryPolicy ?? {}),
      });
      const nextMetadata = input.metadata ?? priorParts.metadata;

      const evaluation = evaluateBotClickRisk(nextSignals, nextThresholds);
      const retryBackoffScheduleMs = buildJitterBackoffSchedule({
        maxAttempts: nextRetryPolicy.maxAttempts,
        baseDelayMs: nextRetryPolicy.baseDelayMs,
        maxDelayMs: nextRetryPolicy.maxDelayMs,
        seed: `${tenantId}:${nextPolicyName}:v${existing.version + 1}`,
      });

      const nextBlockedCount =
        input.signals && evaluation.verdict === "block"
          ? existing.blockedCount + 1
          : existing.blockedCount;

      const payloadJson = {
        signals: nextSignals,
        thresholds: nextThresholds,
        retryPolicy: nextRetryPolicy,
        evaluation,
        retryBackoffScheduleMs,
        metadata: nextMetadata,
      };

      const auditChecksum = sha256Canonical({
        tenantId,
        featureCode: F07_FEATURE_CODE,
        id,
        policyName: nextPolicyName,
        status: nextStatus,
        blockedCount: nextBlockedCount,
        expectedVersion: input.expectedVersion,
        payloadJson,
      });

      const updated = await runtime.repos.f07.updateOptimistic({
        tenantId,
        id,
        expectedVersion: input.expectedVersion,
        data: {
          policyName: nextPolicyName,
          status: nextStatus,
          payloadJson,
          auditChecksum,
          blockedCount: nextBlockedCount,
          updatedBy: actorId,
        },
      });

      const ledgerEntry = await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: F07_FEATURE_CODE,
        entityId: updated.id,
        actorId,
        action: "UPDATE_BOT_FILTER_POLICY",
        amountCents: 0,
        payload: {
          policyName: updated.policyName,
          status: updated.status,
          version: updated.version,
          riskScore: evaluation.riskScore,
          verdict: evaluation.verdict,
          blockedCount: updated.blockedCount,
          auditChecksum,
        },
      });

      const event = buildCloudEventEnvelope<Record<string, unknown>>({
        type: F07_EVENT_TYPE,
        source: F07_ROUTE_KEY,
        subject: updated.id,
        tenantId,
        signingSecret: runtime.signingSecret,
        data: {
          action: "updated",
          item: updated,
          evaluation,
          retryBackoffScheduleMs,
          auditChecksum,
          ledgerEntryHash: ledgerEntry.entryHash,
        },
      });

      const responseBody: F07MutationResponse = {
        item: updated,
        evaluation,
        retryBackoffScheduleMs,
        auditChecksum,
        ledgerEntryHash: ledgerEntry.entryHash,
        event,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: F07_ROUTE_KEY,
          idempKey,
          requestHash,
          responseCode: 200,
          responseJson: responseBody,
        });
      }

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse(responseBody, 200);
    } catch (err) {
      if (err instanceof OptimisticLockConflictError) {
        return jsonResponse(
          {
            error: {
              code: "OPTIMISTIC_LOCK_CONFLICT",
              message: err.message,
            },
          },
          409,
        );
      }
      if (err instanceof EntityNotFoundError) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: err.message,
            },
          },
          404,
        );
      }
      runtime.circuitBreaker.recordFailure(tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Failed to update bot-click filtering policy.",
          },
        },
        500,
      );
    }
  };

  const DELETE = async (req: Request): Promise<Response> => {
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    let bodyId = "";
    let bodyTenantId: string | undefined;

    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.toLowerCase().indexOf("application/json") !== -1) {
      const parsedJson = await safeParseJsonBody(req);
      if (!parsedJson.ok) {
        return parsedJson.response;
      }
      if (
        parsedJson.data &&
        typeof parsedJson.data === "object" &&
        !Array.isArray(parsedJson.data)
      ) {
        const record = parsedJson.data as Record<string, unknown>;
        if (typeof record.id === "string") {
          bodyId = record.id;
        }
        if (typeof record.tenantId === "string") {
          bodyTenantId = record.tenantId;
        } else if (typeof record.workspaceId === "string") {
          bodyTenantId = record.workspaceId;
        }
      }
    }

    const id = (url.searchParams.get("id") ?? bodyId).trim();
    if (!id) {
      return jsonResponse(
        {
          error: {
            code: "MISSING_ID",
            message: "Policy id is required for DELETE.",
          },
        },
        400,
      );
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

    const tenantId = auth.principal.tenantId;
    const actorId = auth.principal.actorId;

    try {
      const existing = await runtime.repos.f07.findById(tenantId, id);
      if (!existing) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Bot-click filtering policy not found.",
            },
          },
          404,
        );
      }

      const deleted = await runtime.repos.f07.deleteById(tenantId, id);
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Bot-click filtering policy not found.",
            },
          },
          404,
        );
      }

      const auditChecksum = sha256Canonical({
        tenantId,
        featureCode: F07_FEATURE_CODE,
        id,
        policyName: existing.policyName,
        action: "DELETE_BOT_FILTER_POLICY",
      });

      const ledgerEntry = await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: F07_FEATURE_CODE,
        entityId: id,
        actorId,
        action: "DELETE_BOT_FILTER_POLICY",
        amountCents: 0,
        payload: {
          policyName: existing.policyName,
          auditChecksum,
        },
      });

      const event = buildCloudEventEnvelope<Record<string, unknown>>({
        type: F07_EVENT_TYPE,
        source: F07_ROUTE_KEY,
        subject: id,
        tenantId,
        signingSecret: runtime.signingSecret,
        data: {
          action: "deleted",
          id,
          policyName: existing.policyName,
          auditChecksum,
          ledgerEntryHash: ledgerEntry.entryHash,
        },
      });

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse(
        {
          deleted: true,
          id,
          auditChecksum,
          ledgerEntryHash: ledgerEntry.entryHash,
          event,
        },
        200,
      );
    } catch {
      runtime.circuitBreaker.recordFailure(tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "Failed to delete bot-click filtering policy.",
          },
        },
        500,
      );
    }
  };

  return { GET, POST, PATCH, DELETE };
}
