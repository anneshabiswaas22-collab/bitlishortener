import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch3Request,
  extractBatch3TenantId,
  getR29Batch3Runtime,
  type R29Batch3Runtime,
} from "@/lib/r29/batch3/composition-root";
import type { F11TelemetrySloRow } from "@/lib/r29/batch3/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F11_FEATURE_CODE = "R29-F11";
export const F11_ROUTE_KEY =
  "/api/v2/bitlishortener/r07-telemetry-error-usage-metering-hook";
export const F11_EVENT_TYPE =
  "com.meridian.r29.r07_telemetry_error_usage_metering_hook.v1";

export const f11CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  windowName: z.string().min(1).max(160),
  serviceName: z.string().min(1).max(128),
  sampleRate: z.number().min(0).max(1).default(0.1),
  errorBudgetPct: z.number().min(50).max(100).default(99.9),
  status: z.enum(["active", "paused"]).default("active"),
  traceSample: z
    .object({
      latencyMs: z.number().min(0),
      isError: z.boolean(),
      costUsd: z.number().min(0),
    })
    .optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f11UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  sampleRate: z.number().min(0).max(1).optional(),
  errorBudgetPct: z.number().min(50).max(100).optional(),
  status: z.enum(["active", "paused"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface AdaptiveSamplingInput {
  traceId: string;
  sampleRate: number;
  latencyMs: number;
  isError: boolean;
  costUsd: number;
  highLatencyThresholdMs?: number;
  costAnomalyThresholdUsd?: number;
}

export interface AdaptiveSamplingResult {
  sampled: boolean;
  reason: string;
  burnRateEstimate: number;
}

export function evaluateAdaptiveSampling(
  params: AdaptiveSamplingInput,
): AdaptiveSamplingResult {
  const highLatencyThresholdMs = params.highLatencyThresholdMs ?? 500;
  const costAnomalyThresholdUsd = params.costAnomalyThresholdUsd ?? 0.05;
  const clampedSampleRate = Math.max(0, Math.min(1, params.sampleRate));

  const errorComponent = params.isError ? 10 : 0;
  const latencyComponent =
    highLatencyThresholdMs > 0 && params.latencyMs >= highLatencyThresholdMs
      ? params.latencyMs / highLatencyThresholdMs
      : 0;
  const costComponent =
    costAnomalyThresholdUsd > 0 && params.costUsd >= costAnomalyThresholdUsd
      ? params.costUsd / costAnomalyThresholdUsd
      : 0;
  const burnRateEstimate = Number(
    (errorComponent + latencyComponent + costComponent).toFixed(4),
  );

  if (params.isError) {
    return {
      sampled: true,
      reason: "TAIL_SAMPLE_ERROR",
      burnRateEstimate,
    };
  }

  if (params.latencyMs >= highLatencyThresholdMs) {
    return {
      sampled: true,
      reason: "TAIL_SAMPLE_HIGH_LATENCY",
      burnRateEstimate,
    };
  }

  if (params.costUsd >= costAnomalyThresholdUsd) {
    return {
      sampled: true,
      reason: "TAIL_SAMPLE_COST_ANOMALY",
      burnRateEstimate,
    };
  }

  if (clampedSampleRate <= 0) {
    return {
      sampled: false,
      reason: "HEAD_SAMPLE_DROP",
      burnRateEstimate,
    };
  }

  if (clampedSampleRate >= 1) {
    return {
      sampled: true,
      reason: "HEAD_SAMPLE_MATCH",
      burnRateEstimate,
    };
  }

  const digest = createHash("sha256").update(params.traceId).digest();
  const bucket = digest.readUInt32BE(0) / 0x100000000;
  if (bucket < clampedSampleRate) {
    return {
      sampled: true,
      reason: "HEAD_SAMPLE_MATCH",
      burnRateEstimate,
    };
  }

  return {
    sampled: false,
    reason: "HEAD_SAMPLE_DROP",
    burnRateEstimate,
  };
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

function serializeF11(row: F11TelemetrySloRow) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    windowName: row.windowName,
    serviceName: row.serviceName,
    sampleRate: row.sampleRate,
    errorBudgetPct: row.errorBudgetPct,
    status: row.status,
    payloadJson: row.payloadJson,
    auditChecksum: row.auditChecksum,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapKnownError(err: unknown): Response | null {
  if (err instanceof z.ZodError) {
    return jsonResponse(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid R29-F11 payload.",
          issues: err.issues,
        },
      },
      400,
    );
  }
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
  return null;
}

export function createF11Handlers(
  getRuntime: () => R29Batch3Runtime = getR29Batch3Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = getRuntime();
      const requestedTenantId = extractBatch3TenantId(req);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      try {
        const items = await runtime.repos.f11Telemetry.listByTenant(
          auth.principal.tenantId,
        );

        const url = new URL(req.url);
        const traceId = url.searchParams.get("traceId");
        const sampling = traceId
          ? evaluateAdaptiveSampling({
              traceId,
              sampleRate: Number(url.searchParams.get("sampleRate") ?? "0.1"),
              latencyMs: Number(url.searchParams.get("latencyMs") ?? "0"),
              isError: url.searchParams.get("isError") === "true",
              costUsd: Number(url.searchParams.get("costUsd") ?? "0"),
            })
          : null;

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          feature: F11_FEATURE_CODE,
          items: items.map(serializeF11),
          ...(sampling ? { sampling } : {}),
          latencyMs: Math.max(0, Date.now() - startedAt),
          circuitState: runtime.circuitBreaker.getState(
            auth.principal.tenantId,
          ),
        });
      } catch (err) {
        const known = mapKnownError(err);
        if (known) {
          return known;
        }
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
      const runtime = getRuntime();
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
      const requestedTenantId = extractBatch3TenantId(req, bodyTenant);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f11CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F11 telemetry SLO window payload.",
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
          F11_ROUTE_KEY,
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

      try {
        const samplingDecision = parsed.data.traceSample
          ? evaluateAdaptiveSampling({
              traceId: idempKey || requestHash,
              sampleRate: parsed.data.sampleRate,
              latencyMs: parsed.data.traceSample.latencyMs,
              isError: parsed.data.traceSample.isError,
              costUsd: parsed.data.traceSample.costUsd,
            })
          : null;

        const auditChecksum = sha256Canonical({
          tenantId: auth.principal.tenantId,
          windowName: parsed.data.windowName,
          serviceName: parsed.data.serviceName,
          sampleRate: parsed.data.sampleRate,
          errorBudgetPct: parsed.data.errorBudgetPct,
          status: parsed.data.status,
          ...(samplingDecision ? { samplingDecision } : {}),
        });

        const payloadJson: Record<string, unknown> = {
          metadata: parsed.data.metadata ?? {},
          ...(parsed.data.traceSample
            ? {
                traceSample: parsed.data.traceSample,
                samplingDecision,
              }
            : {}),
        };

        const created = await runtime.repos.f11Telemetry.create({
          tenantId: auth.principal.tenantId,
          idempotencyKey: idempKey,
          windowName: parsed.data.windowName,
          serviceName: parsed.data.serviceName,
          sampleRate: parsed.data.sampleRate,
          errorBudgetPct: parsed.data.errorBudgetPct,
          status: parsed.data.status,
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const ledger = await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F11_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE_TELEMETRY_SLO_WINDOW",
          payload: {
            windowName: created.windowName,
            serviceName: created.serviceName,
            sampleRate: created.sampleRate,
            errorBudgetPct: created.errorBudgetPct,
            status: created.status,
            ...(samplingDecision ? { samplingDecision } : {}),
            auditChecksum,
          },
        });

        const event = buildCloudEventEnvelope({
          type: F11_EVENT_TYPE,
          source: F11_ROUTE_KEY,
          subject: created.id,
          tenantId: auth.principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            windowName: created.windowName,
            serviceName: created.serviceName,
            sampleRate: created.sampleRate,
            errorBudgetPct: created.errorBudgetPct,
            status: created.status,
            ...(samplingDecision ? { samplingDecision } : {}),
            ledgerHash: ledger.entryHash,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);

        const responseBody = {
          feature: F11_FEATURE_CODE,
          item: serializeF11(created),
          ...(samplingDecision ? { sampling: samplingDecision } : {}),
          event,
          latencyMs: Math.max(0, Date.now() - startedAt),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: auth.principal.tenantId,
            routeKey: F11_ROUTE_KEY,
            idempKey,
            requestHash,
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        return jsonResponse(responseBody, 201);
      } catch (err) {
        const known = mapKnownError(err);
        if (known) {
          return known;
        }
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
      const runtime = getRuntime();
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
      const requestedTenantId = extractBatch3TenantId(req, bodyTenant);
      const auth = await authorizeBatch3Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f11UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F11 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      try {
        const current = await runtime.repos.f11Telemetry.findById(
          auth.principal.tenantId,
          parsed.data.id,
        );
        if (!current) {
          throw new EntityNotFoundError();
        }

        const nextSampleRate = parsed.data.sampleRate ?? current.sampleRate;
        const nextErrorBudgetPct =
          parsed.data.errorBudgetPct ?? current.errorBudgetPct;
        const nextStatus = parsed.data.status ?? current.status;
        const basePayload: Record<string, unknown> =
          typeof current.payloadJson === "object" &&
          current.payloadJson !== null &&
          !Array.isArray(current.payloadJson)
            ? (current.payloadJson as Record<string, unknown>)
            : {};
        const nextPayloadJson: Record<string, unknown> =
          parsed.data.metadata !== undefined
            ? {
                ...basePayload,
                metadata: parsed.data.metadata,
              }
            : basePayload;

        const auditChecksum = sha256Canonical({
          tenantId: auth.principal.tenantId,
          id: current.id,
          sampleRate: nextSampleRate,
          errorBudgetPct: nextErrorBudgetPct,
          status: nextStatus,
          version: current.version + 1,
        });

        const updated = await runtime.repos.f11Telemetry.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            sampleRate: nextSampleRate,
            errorBudgetPct: nextErrorBudgetPct,
            status: nextStatus,
            payloadJson: nextPayloadJson,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F11_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE_TELEMETRY_SLO_WINDOW",
          payload: {
            sampleRate: updated.sampleRate,
            errorBudgetPct: updated.errorBudgetPct,
            status: updated.status,
            version: updated.version,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          feature: F11_FEATURE_CODE,
          item: serializeF11(updated),
        });
      } catch (err) {
        const known = mapKnownError(err);
        if (known) {
          return known;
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
      const runtime = getRuntime();
      const requestedTenantId = extractBatch3TenantId(req);
      const auth = await authorizeBatch3Request({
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

      try {
        const deleted = await runtime.repos.f11Telemetry.deleteById(
          auth.principal.tenantId,
          id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Telemetry SLO window not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F11_FEATURE_CODE,
          entityId: id,
          actorId: auth.principal.actorId,
          action: "DELETE_TELEMETRY_SLO_WINDOW",
          payload: { deleted: true },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({ feature: F11_FEATURE_CODE, deleted: true, id });
      } catch (err) {
        const known = mapKnownError(err);
        if (known) {
          return known;
        }
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "PERSISTENCE_ERROR",
              message: err instanceof Error ? err.message : "Delete failed",
            },
          },
          500,
        );
      }
    },
  };
}
