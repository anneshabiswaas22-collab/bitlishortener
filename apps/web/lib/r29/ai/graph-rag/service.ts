import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch6Request,
  extractBatch6TenantId,
  getR29Batch6Runtime,
  type R29Batch6Runtime,
} from "@/lib/r29/batch6/composition-root";
import type { F28GraphEntityRow } from "@/lib/r29/batch6/prisma-repositories";

export const F28_FEATURE_CODE = "R29-F28";
export const F28_ROUTE_KEY =
  "/api/v2/bitlishortener/r42-lightrag-multi-hop-context-enrichment";
export const F28_CLOUD_EVENT_TYPE =
  "com.meridian.r29.r42_lightrag_multi_hop_context_enrichment.v1";

export const f28CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  entityKey: z.string().min(1).max(128),
  entityType: z
    .enum(["concept", "link", "domain", "campaign", "partner"])
    .default("concept"),
  hopDepth: z.number().int().min(1).max(4).default(2),
  label: z.string().min(1).max(200),
  relatedKeys: z.array(z.string().min(1).max(128)).max(50).default([]),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f28UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  hopDepth: z.number().int().min(1).max(4).optional(),
  label: z.string().min(1).max(200).optional(),
  relatedKeys: z.array(z.string().min(1).max(128)).max(50).optional(),
  status: z.enum(["active", "archived"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f28DeleteSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
});

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function sha256Canonical(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export interface MultiHopNodeResult {
  entityKey: string;
  hop: number;
  score: number;
}

export function computeMultiHopNeighbors(params: {
  seedKey: string;
  maxHops: number;
  adjacency: Record<string, string[]>;
}): MultiHopNodeResult[] {
  const maxHops = Math.min(4, Math.max(1, params.maxHops));
  const visited = new Set<string>([params.seedKey]);
  const results: MultiHopNodeResult[] = [];
  let frontier: Array<{ key: string; hop: number }> = [
    { key: params.seedKey, hop: 0 },
  ];

  while (frontier.length > 0) {
    const nextFrontier: Array<{ key: string; hop: number }> = [];
    for (const node of frontier) {
      if (node.hop >= maxHops) continue;
      const neighbors = params.adjacency[node.key] ?? [];
      for (const neighbor of neighbors) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        const hop = node.hop + 1;
        results.push({
          entityKey: neighbor,
          hop,
          score: Number((1 / hop).toFixed(4)),
        });
        nextFrontier.push({ key: neighbor, hop });
      }
    }
    frontier = nextFrontier;
  }

  return results.sort((a, b) =>
    b.score !== a.score
      ? b.score - a.score
      : a.entityKey.localeCompare(b.entityKey),
  );
}

function serializeF28(row: F28GraphEntityRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  return {
    id: row.id,
    tenantId: row.tenantId,
    entityKey: row.entityKey,
    entityType: row.entityType,
    hopDepth: row.hopDepth,
    status: row.status,
    label: typeof payload.label === "string" ? payload.label : row.entityKey,
    relatedKeys: Array.isArray(payload.relatedKeys) ? payload.relatedKeys : [],
    metadata: payload.metadata ?? {},
    auditChecksum: row.auditChecksum,
    version: row.version,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function buildCloudEvent(params: {
  tenantId: string;
  action: string;
  entityId: string;
  data: Record<string, unknown>;
}) {
  return {
    specversion: "1.0",
    id: randomUUID(),
    source: F28_ROUTE_KEY,
    type: F28_CLOUD_EVENT_TYPE,
    time: new Date().toISOString(),
    tenantid: params.tenantId,
    action: params.action,
    subject: params.entityId,
    data: params.data,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export function createF28Handlers(
  runtimeOverrides?: Partial<R29Batch6Runtime>,
) {
  const getRuntime = () => getR29Batch6Runtime(runtimeOverrides);

  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch6TenantId(req);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const url = new URL(req.url);
        const id = url.searchParams.get("id");
        const seedKey = url.searchParams.get("seedKey");

        if (id) {
          const row = await runtime.repos.f28Graph.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Graph entity not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF28(row) });
        }

        const rows = await runtime.repos.f28Graph.listByTenant(
          auth.principal.tenantId,
          200,
        );
        const items = rows.map(serializeF28);

        if (seedKey) {
          const adjacency: Record<string, string[]> = {};
          for (const item of items) {
            adjacency[item.entityKey] = item.relatedKeys.filter(
              (k): k is string => typeof k === "string",
            );
          }
          const maxHops = Number(url.searchParams.get("hops") ?? "2");
          const neighbors = computeMultiHopNeighbors({
            seedKey,
            maxHops: Number.isFinite(maxHops) ? maxHops : 2,
            adjacency,
          });
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ seedKey, neighbors, count: neighbors.length });
        }

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({ items, count: items.length });
      } catch (err) {
        runtime.circuitBreaker.recordFailure(auth.principal.tenantId);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Database error.",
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

      const parsed = f28CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid LightRAG graph entity payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch6TenantId(req, input.workspaceId);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      const idempKey = req.headers.get("idempotency-key")?.trim() || null;

      try {
        if (idempKey) {
          const cached = await runtime.repos.idempotency.find(
            tenantId,
            F28_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const uniqueRelated = [...new Set(input.relatedKeys)].sort();
        const payloadJson = {
          label: input.label,
          relatedKeys: uniqueRelated,
          metadata: input.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F28_FEATURE_CODE,
          tenantId,
          entityKey: input.entityKey,
          entityType: input.entityType,
          hopDepth: input.hopDepth,
          relatedKeys: uniqueRelated,
        });

        const created = await runtime.repos.f28Graph.create({
          tenantId,
          idempotencyKey: idempKey,
          entityKey: input.entityKey,
          entityType: input.entityType,
          hopDepth: input.hopDepth,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F28_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE",
          payload: {
            entityKey: input.entityKey,
            entityType: input.entityType,
            edgeCount: uniqueRelated.length,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF28(created),
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: {
              entityKey: input.entityKey,
              entityType: input.entityType,
              edgeCount: uniqueRelated.length,
            },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F28_ROUTE_KEY,
            idempKey,
            requestHash: sha256Canonical(input),
            responseCode: 201,
            responseJson: responsePayload,
          });
        }

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse(responsePayload, 201);
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "VERSION_CONFLICT",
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
                message: "Graph entity not found.",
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
              message: err instanceof Error ? err.message : "Database error.",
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

      const parsed = f28UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid LightRAG graph update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch6TenantId(req, input.workspaceId);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const existing = await runtime.repos.f28Graph.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: { code: "NOT_FOUND", message: "Graph entity not found." },
            },
            404,
          );
        }

        const existingPayload = (existing.payloadJson ?? {}) as Record<
          string,
          unknown
        >;
        const nextHopDepth = input.hopDepth ?? existing.hopDepth;
        const nextStatus = input.status ?? existing.status;
        const nextRelated = input.relatedKeys
          ? [...new Set(input.relatedKeys)].sort()
          : ((existingPayload.relatedKeys as string[] | undefined) ?? []);
        const nextLabel =
          input.label ??
          (typeof existingPayload.label === "string"
            ? existingPayload.label
            : existing.entityKey);

        const nextPayload = {
          ...existingPayload,
          label: nextLabel,
          relatedKeys: nextRelated,
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F28_FEATURE_CODE,
          tenantId,
          id: existing.id,
          hopDepth: nextHopDepth,
          status: nextStatus,
          relatedKeys: nextRelated,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f28Graph.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            hopDepth: nextHopDepth,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });
        if (!updated) {
          return jsonResponse(
            {
              error: {
                code: "VERSION_CONFLICT",
                message: "Optimistic locking conflict; reload and retry.",
              },
            },
            409,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F28_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE",
          payload: {
            hopDepth: nextHopDepth,
            status: nextStatus,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF28(updated),
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: { hopDepth: nextHopDepth, status: nextStatus },
          }),
        });
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "VERSION_CONFLICT",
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
                message: "Graph entity not found.",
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
              message: err instanceof Error ? err.message : "Database error.",
            },
          },
          500,
        );
      }
    },

    async DELETE(req: Request): Promise<Response> {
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

      const parsed = f28DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid LightRAG graph delete payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch6TenantId(req, input.workspaceId);
      const auth = await authorizeBatch6Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const deleted = await runtime.repos.f28Graph.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: { code: "NOT_FOUND", message: "Graph entity not found." },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F28_FEATURE_CODE,
          entityId: input.id,
          actorId: auth.principal.actorId,
          action: "DELETE",
          payload: { id: input.id },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({ deleted: true, id: input.id });
      } catch (err) {
        if (err instanceof OptimisticLockConflictError) {
          return jsonResponse(
            {
              error: {
                code: "VERSION_CONFLICT",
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
                message: "Graph entity not found.",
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
              message: err instanceof Error ? err.message : "Database error.",
            },
          },
          500,
        );
      }
    },
  };
}
