import { createHash } from "node:crypto";
import { z } from "zod";
import {
  authorizeBatch5Request,
  extractBatch5TenantId,
  getR29Batch5Runtime,
  type R29Batch5Runtime,
} from "@/lib/r29/batch5/composition-root";
import type { F21EdgeCacheRow } from "@/lib/r29/batch5/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F21_FEATURE_CODE = "R29-F21";
export const F21_ROUTE_KEY =
  "/api/v2/bitlishortener/edge-caching-streaming-latency-optimization";
export const F21_EVENT_TYPE =
  "com.meridian.r29.edge_caching_streaming_latency_optimization.v1";

export const f21CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  policyKey: z
    .string()
    .min(2)
    .max(128)
    .regex(/^[a-zA-Z0-9._-]+$/),
  routePattern: z.string().min(1).max(256),
  ttlSeconds: z.number().int().min(0).max(31_536_000),
  staleWhileRevalidate: z.number().int().min(0).max(86_400),
  surrogateKeys: z.array(z.string().min(1).max(128)).max(32).optional(),
  streamingEnabled: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f21UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  ttlSeconds: z.number().int().min(0).max(31_536_000).optional(),
  staleWhileRevalidate: z.number().int().min(0).max(86_400).optional(),
  status: z.enum(["active", "bypassed", "purging", "deprecated"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface LatencyBudgetEvaluation {
  targetP95Ms: number;
  estimatedOriginOffloadPct: number;
  streamingEnabled: boolean;
  status: "within_budget" | "at_risk" | "bypassed";
}

export function buildCacheControlHeader(
  ttlSeconds: number,
  staleWhileRevalidate: number,
  streamingEnabled = false,
): string {
  const safeTtl = Math.max(0, Math.floor(ttlSeconds));
  const safeSwr = Math.max(0, Math.floor(staleWhileRevalidate));
  if (safeTtl === 0) {
    return "no-store";
  }
  const directives = [
    "public",
    `max-age=${safeTtl}`,
    `s-maxage=${safeTtl}`,
    `stale-while-revalidate=${safeSwr}`,
  ];
  if (streamingEnabled) {
    directives.push("no-transform");
  }
  return directives.join(", ");
}

export function buildSurrogateControlHeader(
  ttlSeconds: number,
  staleWhileRevalidate: number,
  surrogateKeys?: string[],
): { surrogateControl: string; surrogateKey?: string } {
  const safeTtl = Math.max(0, Math.floor(ttlSeconds));
  const safeSwr = Math.max(0, Math.floor(staleWhileRevalidate));
  const surrogateControl =
    safeTtl === 0
      ? "no-store"
      : `max-age=${safeTtl}, stale-while-revalidate=${safeSwr}`;
  const cleanedKeys = (surrogateKeys ?? [])
    .map((key) => key.trim())
    .filter((key) => key.length > 0);
  if (cleanedKeys.length === 0) {
    return { surrogateControl };
  }
  return {
    surrogateControl,
    surrogateKey: [...new Set(cleanedKeys)].sort().join(" "),
  };
}

export function computeWeakEtag(payload: unknown): string {
  const digest =
    typeof payload === "string"
      ? createHash("sha256").update(payload, "utf8").digest("hex")
      : sha256Canonical(payload);
  return `W/"${digest.slice(0, 32)}"`;
}

export function evaluateLatencyBudget(params: {
  ttlSeconds: number;
  staleWhileRevalidate: number;
  streamingEnabled: boolean;
  status: string;
}): LatencyBudgetEvaluation {
  if (params.status === "bypassed" || params.ttlSeconds === 0) {
    return {
      targetP95Ms: params.streamingEnabled ? 180 : 250,
      estimatedOriginOffloadPct: 0,
      streamingEnabled: params.streamingEnabled,
      status: "bypassed",
    };
  }
  const effectiveWindow = params.ttlSeconds + params.staleWhileRevalidate;
  const offloadPct = Math.min(
    99,
    Math.round(50 + Math.min(49, Math.log10(effectiveWindow + 1) * 12)),
  );
  const targetP95Ms = params.streamingEnabled ? 45 : 85;
  const status: LatencyBudgetEvaluation["status"] =
    effectiveWindow >= 30 || params.streamingEnabled
      ? "within_budget"
      : "at_risk";
  return {
    targetP95Ms,
    estimatedOriginOffloadPct: offloadPct,
    streamingEnabled: params.streamingEnabled,
    status,
  };
}

function serializeCachePolicyRow(row: F21EdgeCacheRow) {
  const payload =
    row.payloadJson && typeof row.payloadJson === "object"
      ? (row.payloadJson as Record<string, unknown>)
      : {};
  const streamingEnabled = Boolean(payload.streamingEnabled);
  const surrogateKeys = Array.isArray(payload.surrogateKeys)
    ? payload.surrogateKeys.filter(
        (item): item is string => typeof item === "string",
      )
    : [];
  const cacheControl =
    typeof payload.cacheControl === "string"
      ? payload.cacheControl
      : buildCacheControlHeader(
          row.ttlSeconds,
          row.staleWhileRevalidate,
          streamingEnabled,
        );
  const surrogateHeaders = buildSurrogateControlHeader(
    row.ttlSeconds,
    row.staleWhileRevalidate,
    surrogateKeys,
  );
  const etag =
    typeof payload.etag === "string"
      ? payload.etag
      : computeWeakEtag({
          policyKey: row.policyKey,
          routePattern: row.routePattern,
          ttlSeconds: row.ttlSeconds,
          staleWhileRevalidate: row.staleWhileRevalidate,
          status: row.status,
          version: row.version,
        });
  const latencyBudget = evaluateLatencyBudget({
    ttlSeconds: row.ttlSeconds,
    staleWhileRevalidate: row.staleWhileRevalidate,
    streamingEnabled,
    status: row.status,
  });

  return {
    id: row.id,
    tenantId: row.tenantId,
    policyKey: row.policyKey,
    routePattern: row.routePattern,
    ttlSeconds: row.ttlSeconds,
    staleWhileRevalidate: row.staleWhileRevalidate,
    status: row.status,
    streamingEnabled,
    surrogateKeys,
    cacheControl,
    surrogateControl: surrogateHeaders.surrogateControl,
    ...(surrogateHeaders.surrogateKey
      ? { surrogateKey: surrogateHeaders.surrogateKey }
      : {}),
    etag,
    latencyBudget,
    metadata:
      payload.metadata && typeof payload.metadata === "object"
        ? (payload.metadata as Record<string, unknown>)
        : {},
    version: row.version,
    auditChecksum: row.auditChecksum,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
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
      ...extraHeaders,
    },
  });
}

export function createF21Handlers(
  getRuntime: () => R29Batch5Runtime = getR29Batch5Runtime,
) {
  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch5TenantId(req);
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const rows = await runtime.repos.f21Cache.listByTenant(
          auth.principal.tenantId,
        );
        const items = rows.map(serializeCachePolicyRow);
        const etag = computeWeakEtag(
          items.map((item) => ({
            id: item.id,
            version: item.version,
            auditChecksum: item.auditChecksum,
          })),
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          {
            feature: F21_FEATURE_CODE,
            tenantId: auth.principal.tenantId,
            items,
            count: items.length,
          },
          200,
          { ETag: etag },
        );
      } catch (error) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to list edge cache policies.",
            },
          },
          500,
        );
      }
    },

    async POST(req: Request): Promise<Response> {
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

      const parsed = f21CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F21 edge cache policy payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempotencyKey =
        req.headers.get("idempotency-key")?.trim() || undefined;

      try {
        if (idempotencyKey) {
          const existing = await runtime.repos.idempotency.find(
            tenantId,
            F21_ROUTE_KEY,
            idempotencyKey,
          );
          if (existing) {
            return jsonResponse(
              {
                ...(existing.responseJson as Record<string, unknown>),
                idempotentReplay: true,
              },
              existing.responseCode,
            );
          }
        }

        const streamingEnabled = Boolean(input.streamingEnabled);
        const surrogateKeys = [...new Set(input.surrogateKeys ?? [])].sort();
        const status = input.ttlSeconds === 0 ? "bypassed" : "active";
        const cacheControl = buildCacheControlHeader(
          input.ttlSeconds,
          input.staleWhileRevalidate,
          streamingEnabled,
        );
        const surrogateHeaders = buildSurrogateControlHeader(
          input.ttlSeconds,
          input.staleWhileRevalidate,
          surrogateKeys,
        );
        const latencyBudget = evaluateLatencyBudget({
          ttlSeconds: input.ttlSeconds,
          staleWhileRevalidate: input.staleWhileRevalidate,
          streamingEnabled,
          status,
        });
        const etag = computeWeakEtag({
          tenantId,
          policyKey: input.policyKey,
          routePattern: input.routePattern,
          ttlSeconds: input.ttlSeconds,
          staleWhileRevalidate: input.staleWhileRevalidate,
          surrogateKeys,
          streamingEnabled,
          status,
          version: 1,
        });

        const payloadJson = {
          surrogateKeys,
          streamingEnabled,
          cacheControl,
          surrogateControl: surrogateHeaders.surrogateControl,
          ...(surrogateHeaders.surrogateKey
            ? { surrogateKey: surrogateHeaders.surrogateKey }
            : {}),
          etag,
          latencyBudget,
          metadata: input.metadata ?? {},
        };

        const auditChecksum = sha256Canonical({
          feature: F21_FEATURE_CODE,
          tenantId,
          policyKey: input.policyKey,
          routePattern: input.routePattern,
          ttlSeconds: input.ttlSeconds,
          staleWhileRevalidate: input.staleWhileRevalidate,
          status,
          etag,
        });

        const created = await runtime.repos.f21Cache.create({
          tenantId,
          idempotencyKey: idempotencyKey ?? null,
          policyKey: input.policyKey,
          routePattern: input.routePattern,
          ttlSeconds: input.ttlSeconds,
          staleWhileRevalidate: input.staleWhileRevalidate,
          status,
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const event = buildCloudEventEnvelope({
          type: F21_EVENT_TYPE,
          source: F21_ROUTE_KEY,
          tenantId,
          subject: created.id,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            policyKey: created.policyKey,
            routePattern: created.routePattern,
            ttlSeconds: created.ttlSeconds,
            staleWhileRevalidate: created.staleWhileRevalidate,
            status: created.status,
            cacheControl,
            surrogateControl: surrogateHeaders.surrogateControl,
            etag,
            latencyBudget,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F21_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "edge_cache.create",
          payload: {
            policyKey: created.policyKey,
            routePattern: created.routePattern,
            ttlSeconds: created.ttlSeconds,
            staleWhileRevalidate: created.staleWhileRevalidate,
            etag,
            auditChecksum,
          },
        });

        const responseBody = {
          feature: F21_FEATURE_CODE,
          tenantId,
          item: serializeCachePolicyRow(created),
          event,
        };

        if (idempotencyKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F21_ROUTE_KEY,
            idempKey: idempotencyKey,
            requestHash: sha256Canonical({
              policyKey: input.policyKey,
              routePattern: input.routePattern,
              ttlSeconds: input.ttlSeconds,
              staleWhileRevalidate: input.staleWhileRevalidate,
              surrogateKeys,
              streamingEnabled,
            }),
            responseCode: 201,
            responseJson: responseBody,
          });
        }

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(responseBody, 201, { ETag: etag });
      } catch (error) {
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to create edge cache policy.",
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

      const parsed = f21UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F21 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId: input.workspaceId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const current = await runtime.repos.f21Cache.findById(
          tenantId,
          input.id,
        );
        if (!current) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Edge cache policy not found for tenant.",
              },
            },
            404,
          );
        }

        const currentPayload =
          current.payloadJson && typeof current.payloadJson === "object"
            ? (current.payloadJson as Record<string, unknown>)
            : {};
        const nextTtlSeconds = input.ttlSeconds ?? current.ttlSeconds;
        const nextSwr =
          input.staleWhileRevalidate ?? current.staleWhileRevalidate;
        const nextStatus = input.status ?? current.status;
        const streamingEnabled = Boolean(currentPayload.streamingEnabled);
        const surrogateKeys = Array.isArray(currentPayload.surrogateKeys)
          ? currentPayload.surrogateKeys.filter(
              (item): item is string => typeof item === "string",
            )
          : [];
        const nextVersion = input.expectedVersion + 1;
        const cacheControl = buildCacheControlHeader(
          nextTtlSeconds,
          nextSwr,
          streamingEnabled,
        );
        const surrogateHeaders = buildSurrogateControlHeader(
          nextTtlSeconds,
          nextSwr,
          surrogateKeys,
        );
        const latencyBudget = evaluateLatencyBudget({
          ttlSeconds: nextTtlSeconds,
          staleWhileRevalidate: nextSwr,
          streamingEnabled,
          status: nextStatus,
        });
        const etag = computeWeakEtag({
          tenantId,
          policyKey: current.policyKey,
          routePattern: current.routePattern,
          ttlSeconds: nextTtlSeconds,
          staleWhileRevalidate: nextSwr,
          surrogateKeys,
          streamingEnabled,
          status: nextStatus,
          version: nextVersion,
        });

        const nextPayload = {
          ...currentPayload,
          surrogateKeys,
          streamingEnabled,
          cacheControl,
          surrogateControl: surrogateHeaders.surrogateControl,
          ...(surrogateHeaders.surrogateKey
            ? { surrogateKey: surrogateHeaders.surrogateKey }
            : {}),
          etag,
          latencyBudget,
          metadata: input.metadata ?? currentPayload.metadata ?? {},
        };

        const nextAuditChecksum = sha256Canonical({
          feature: F21_FEATURE_CODE,
          tenantId,
          policyKey: current.policyKey,
          routePattern: current.routePattern,
          ttlSeconds: nextTtlSeconds,
          staleWhileRevalidate: nextSwr,
          status: nextStatus,
          etag,
          version: nextVersion,
        });

        const updated = await runtime.repos.f21Cache.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            ttlSeconds: nextTtlSeconds,
            staleWhileRevalidate: nextSwr,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum: nextAuditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F21_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "edge_cache.update",
          payload: {
            policyKey: updated.policyKey,
            ttlSeconds: updated.ttlSeconds,
            staleWhileRevalidate: updated.staleWhileRevalidate,
            status: updated.status,
            etag,
            version: updated.version,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(
          {
            feature: F21_FEATURE_CODE,
            tenantId,
            item: serializeCachePolicyRow(updated),
          },
          200,
          { ETag: etag },
        );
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
            { error: { code: "NOT_FOUND", message: error.message } },
            404,
          );
        }
        runtime.circuitBreaker.recordFailure(tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to update edge cache policy.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const url = new URL(req.url);
      const id = url.searchParams.get("id")?.trim() || "";
      const requestedTenantId = extractBatch5TenantId(req);
      const auth = await authorizeBatch5Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;
      if (!id) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Query parameter 'id' is required.",
            },
          },
          400,
        );
      }

      try {
        const deleted = await runtime.repos.f21Cache.deleteById(
          auth.principal.tenantId,
          id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Edge cache policy not found for tenant.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F21_FEATURE_CODE,
          entityId: id,
          actorId: auth.principal.actorId,
          action: "edge_cache.delete",
          payload: { id },
        });
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse(
          { feature: F21_FEATURE_CODE, deleted: true, id },
          200,
        );
      } catch (error) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to delete edge cache policy.",
            },
          },
          500,
        );
      }
    },
  };
}
