import { z } from "zod";
import {
  authorizeBatch2Request,
  extractBatch2TenantId,
  getR29Batch2Runtime,
  type R29Batch2Runtime,
} from "@/lib/r29/batch2/composition-root";
import type { F10AiTraceRow } from "@/lib/r29/batch2/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F10_FEATURE_CODE = "R29-F10";
export const F10_ROUTE_KEY =
  "/api/v2/bitlishortener/r38-unified-ai-router-dlp-guardrails";
export const F10_EVENT_TYPE =
  "com.meridian.r29.r38_unified_ai_router_dlp_guardrails.v1";

export const f10CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  routeName: z.string().min(1).max(160),
  promptSample: z.string().min(1).max(8000),
  qualityFloor: z.number().min(0).max(1).default(0.75),
  latencyBudgetMs: z.number().int().min(20).max(10_000).default(250),
  maxCostUsd: z.number().min(0.0001).max(10).default(0.05),
  dlpMode: z.enum(["block", "redact", "audit"]).default("redact"),
  status: z.enum(["active", "paused"]).default("active"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f10UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  latencyBudgetMs: z.number().int().min(20).max(10_000).optional(),
  maxCostUsd: z.number().min(0.0001).max(10).optional(),
  status: z.enum(["active", "paused"]).optional(),
});

interface ModelCandidate {
  id: string;
  quality: number;
  latencyMs: number;
  costUsdPerCall: number;
}

const MODEL_POOL: ModelCandidate[] = [
  {
    id: "gemini-2.5-flash-lite",
    quality: 0.78,
    latencyMs: 110,
    costUsdPerCall: 0.0006,
  },
  {
    id: "gemini-2.5-flash",
    quality: 0.89,
    latencyMs: 220,
    costUsdPerCall: 0.0024,
  },
  {
    id: "gemini-2.5-pro",
    quality: 0.96,
    latencyMs: 650,
    costUsdPerCall: 0.015,
  },
];

export interface DlpScanResult {
  verdict: "clean" | "redacted" | "blocked";
  findings: string[];
  sanitizedText: string;
}

export function scanAndGuardPromptDlp(
  text: string,
  mode: "block" | "redact" | "audit",
): DlpScanResult {
  const findings: string[] = [];
  let sanitized = text;

  const rules: Array<{ label: string; regex: RegExp; mask: string }> = [
    {
      label: "private_key_pem",
      regex:
        /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      mask: "[REDACTED_PRIVATE_KEY]",
    },
    {
      label: "api_key_token",
      regex:
        /\b(?:sk-[a-zA-Z0-9]{16,}|ghp_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g,
      mask: "[REDACTED_API_KEY]",
    },
    {
      label: "us_ssn",
      regex: /\b\d{3}-\d{2}-\d{4}\b/g,
      mask: "[REDACTED_SSN]",
    },
    {
      label: "email_address",
      regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
      mask: "[REDACTED_EMAIL]",
    },
  ];

  for (const rule of rules) {
    if (rule.regex.test(sanitized)) {
      findings.push(rule.label);
      if (mode === "redact") {
        sanitized = sanitized.replace(rule.regex, rule.mask);
      }
    }
  }

  if (findings.length === 0) {
    return { verdict: "clean", findings: [], sanitizedText: text };
  }
  if (mode === "block") {
    return {
      verdict: "blocked",
      findings,
      sanitizedText: "[BLOCKED_BY_DLP_POLICY]",
    };
  }
  if (mode === "redact") {
    return { verdict: "redacted", findings, sanitizedText: sanitized };
  }
  return { verdict: "clean", findings, sanitizedText: text };
}

export function selectParetoOptimalModel(params: {
  qualityFloor: number;
  latencyBudgetMs: number;
  maxCostUsd: number;
}): ModelCandidate {
  const feasible = MODEL_POOL.filter(
    (m) =>
      m.quality >= params.qualityFloor &&
      m.latencyMs <= params.latencyBudgetMs &&
      m.costUsdPerCall <= params.maxCostUsd,
  );
  if (feasible.length === 0) {
    return MODEL_POOL[0];
  }
  return feasible.sort((a, b) => {
    const scoreA = a.quality / (a.costUsdPerCall * 1000 + a.latencyMs / 1000);
    const scoreB = b.quality / (b.costUsdPerCall * 1000 + b.latencyMs / 1000);
    return scoreB - scoreA;
  })[0];
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function serializeF10(row: F10AiTraceRow) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    routeName: row.routeName,
    selectedModel: row.selectedModel,
    dlpVerdict: row.dlpVerdict,
    estimatedCostUsd: row.estimatedCostUsd,
    latencyBudgetMs: row.latencyBudgetMs,
    status: row.status,
    auditChecksum: row.auditChecksum,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createF10Handlers(
  runtimeProvider: () => R29Batch2Runtime = () => getR29Batch2Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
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

      try {
        const items = await runtime.repos.f10.listByTenant(
          auth.principal.tenantId,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          feature: F10_FEATURE_CODE,
          items: items.map(serializeF10),
          latencyMs: Math.max(0, Date.now() - startedAt),
          circuitState: runtime.circuitBreaker.getState(
            auth.principal.tenantId,
          ),
        });
      } catch (err) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Unexpected error",
            },
          },
          500,
        );
      }
    },

    async POST(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = runtimeProvider();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const bodyTenant =
        rawBody && typeof rawBody === "object"
          ? String((rawBody as Record<string, unknown>).workspaceId || "")
          : "";
      const requestedTenantId = extractBatch2TenantId(req, bodyTenant);
      const auth = await authorizeBatch2Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f10CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F10 AI router payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const idempKey = req.headers.get("idempotency-key")?.trim() || null;
      const requestHash = sha256Canonical(parsed.data);
      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          auth.principal.tenantId,
          F10_ROUTE_KEY,
          idempKey,
        );
        if (existing) {
          if (existing.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_CONFLICT",
                  message: "Idempotency-Key reused with different payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(existing.responseJson, existing.responseCode, {
            "X-Idempotent-Replay": "true",
          });
        }
      }

      const dlp = scanAndGuardPromptDlp(
        parsed.data.promptSample,
        parsed.data.dlpMode,
      );
      if (dlp.verdict === "blocked") {
        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F10_FEATURE_CODE,
          entityId: parsed.data.routeName,
          actorId: auth.principal.actorId,
          action: "DLP_BLOCK_PROMPT",
          payload: { findings: dlp.findings },
        });
        return jsonResponse(
          {
            error: {
              code: "DLP_POLICY_BLOCKED",
              message: "Prompt blocked by DLP guardrail policy.",
              findings: dlp.findings,
            },
          },
          422,
        );
      }

      const selected = selectParetoOptimalModel({
        qualityFloor: parsed.data.qualityFloor,
        latencyBudgetMs: parsed.data.latencyBudgetMs,
        maxCostUsd: parsed.data.maxCostUsd,
      });

      try {
        const auditChecksum = sha256Canonical({
          tenantId: auth.principal.tenantId,
          routeName: parsed.data.routeName,
          selectedModel: selected.id,
          dlpVerdict: dlp.verdict,
          findings: dlp.findings,
        });

        const created = await runtime.repos.f10.create({
          tenantId: auth.principal.tenantId,
          idempotencyKey: idempKey,
          routeName: parsed.data.routeName,
          selectedModel: selected.id,
          dlpVerdict: dlp.verdict,
          estimatedCostUsd: selected.costUsdPerCall,
          latencyBudgetMs: parsed.data.latencyBudgetMs,
          status: parsed.data.status,
          payloadJson: {
            findings: dlp.findings,
            sanitizedPromptDigest: sha256Canonical(dlp.sanitizedText),
            metadata: parsed.data.metadata ?? {},
          },
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const ledger = await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F10_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE_AI_ROUTE_TRACE",
          payload: {
            selectedModel: selected.id,
            dlpVerdict: dlp.verdict,
            auditChecksum,
          },
        });

        const event = buildCloudEventEnvelope({
          type: F10_EVENT_TYPE,
          source: F10_ROUTE_KEY,
          subject: created.id,
          tenantId: auth.principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            selectedModel: selected.id,
            dlpVerdict: dlp.verdict,
            ledgerHash: ledger.entryHash,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);

        const responseBody = {
          feature: F10_FEATURE_CODE,
          item: serializeF10(created),
          dlp: {
            verdict: dlp.verdict,
            findings: dlp.findings,
            sanitizedText: dlp.sanitizedText,
          },
          routing: selected,
          event,
          latencyMs: Math.max(0, Date.now() - startedAt),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: auth.principal.tenantId,
            routeKey: F10_ROUTE_KEY,
            idempKey,
            requestHash,
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        return jsonResponse(responseBody, 201);
      } catch (err) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "PERSISTENCE_ERROR",
              message: err instanceof Error ? err.message : "Create failed",
            },
          },
          500,
        );
      }
    },

    async PATCH(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      let rawBody: unknown;
      try {
        rawBody = await req.json();
      } catch {
        return jsonResponse(
          { error: { code: "INVALID_JSON", message: "Invalid JSON body." } },
          400,
        );
      }

      const bodyTenant =
        rawBody && typeof rawBody === "object"
          ? String((rawBody as Record<string, unknown>).workspaceId || "")
          : "";
      const requestedTenantId = extractBatch2TenantId(req, bodyTenant);
      const auth = await authorizeBatch2Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f10UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F10 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      try {
        const current = await runtime.repos.f10.findById(
          auth.principal.tenantId,
          parsed.data.id,
        );
        if (!current) {
          throw new EntityNotFoundError();
        }

        const nextStatus = parsed.data.status ?? current.status;
        const nextBudget =
          parsed.data.latencyBudgetMs ?? current.latencyBudgetMs;

        const updated = await runtime.repos.f10.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            status: nextStatus,
            latencyBudgetMs: nextBudget,
            auditChecksum: sha256Canonical({
              tenantId: auth.principal.tenantId,
              id: current.id,
              status: nextStatus,
              latencyBudgetMs: nextBudget,
              version: current.version + 1,
            }),
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F10_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE_AI_ROUTE_TRACE",
          payload: { status: updated.status, version: updated.version },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          feature: F10_FEATURE_CODE,
          item: serializeF10(updated),
        });
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            { error: { code: "VERSION_CONFLICT", message: err.message } },
            409,
          );
        }
        if (err instanceof EntityNotFoundError) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: err.message } },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "PERSISTENCE_ERROR",
              message: err instanceof Error ? err.message : "Update failed",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = runtimeProvider();
      const requestedTenantId = extractBatch2TenantId(req);
      const auth = await authorizeBatch2Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const url = new URL(req.url);
      const id = (url.searchParams.get("id") || "").trim();
      if (!id) {
        return jsonResponse(
          { error: { code: "VALIDATION_ERROR", message: "Missing id param." } },
          400,
        );
      }

      const deleted = await runtime.repos.f10.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          {
            error: { code: "NOT_FOUND", message: "AI route trace not found." },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: F10_FEATURE_CODE,
        entityId: id,
        actorId: auth.principal.actorId,
        action: "DELETE_AI_ROUTE_TRACE",
        payload: { deleted: true },
      });

      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse({ feature: F10_FEATURE_CODE, deleted: true, id });
    },
  };
}
