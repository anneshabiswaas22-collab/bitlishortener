import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  authorizeBatch8Request,
  extractBatch8TenantId,
  getR29Batch8Runtime,
  type R29Batch8Runtime,
} from "@/lib/r29/batch8/composition-root";
import type { F36RegionalShardRow } from "@/lib/r29/batch8/prisma-repositories";

export const F36_FEATURE_CODE = "R29-F36";
export const F36_ROUTE_KEY =
  "/api/v2/bitlishortener/active-active-multi-region-geo-replication";
export const F36_CLOUD_EVENT_TYPE =
  "com.meridian.r29.active_active_multi_region_geo_replication.v1";

export const F36_TTFB_SLA_MS = 80;

export type F36ReplicationMode = "active-active" | "active-passive";
export type F36RegionStatus = "active" | "draining" | "suspended";

export const f36CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  shardKey: z.string().min(1).max(128),
  homeRegion: z.string().min(1).max(64),
  replicaRegions: z.array(z.string().min(1).max(64)).default([]),
  replicationMode: z
    .enum(["active-active", "active-passive"])
    .default("active-active"),
  ttfbBudgetMs: z.number().int().min(10).max(500).default(80),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f36UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  replicaRegions: z.array(z.string().min(1).max(64)).optional(),
  replicationMode: z.enum(["active-active", "active-passive"]).optional(),
  ttfbBudgetMs: z.number().int().min(10).max(500).optional(),
  status: z.enum(["active", "draining", "suspended"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f36DeleteSchema = z.object({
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

export interface GeoRoutingTable {
  homeRegion: string;
  replicaRegions: string[];
  regions: string[];
  ttfbBudgetMs: number;
  slaCompliant: boolean;
  routingDigest: string;
}

export function computeGeoRoutingTable(params: {
  homeRegion: string;
  replicaRegions: readonly string[];
  ttfbBudgetMs: number;
}): GeoRoutingTable {
  const home = params.homeRegion.trim();
  const seen = new Set<string>([home]);
  const dedupedReplicas: string[] = [];

  for (const raw of params.replicaRegions) {
    const region = raw.trim();
    if (!region || seen.has(region)) {
      continue;
    }
    seen.add(region);
    dedupedReplicas.push(region);
  }

  dedupedReplicas.sort((a, b) => a.localeCompare(b));
  const regions = [home, ...dedupedReplicas];
  const slaCompliant = params.ttfbBudgetMs <= F36_TTFB_SLA_MS;

  const routingDigest = sha256Canonical({
    homeRegion: home,
    replicaRegions: dedupedReplicas,
    regions,
    ttfbBudgetMs: params.ttfbBudgetMs,
    slaCompliant,
  });

  return {
    homeRegion: home,
    replicaRegions: dedupedReplicas,
    regions,
    ttfbBudgetMs: params.ttfbBudgetMs,
    slaCompliant,
    routingDigest,
  };
}

export function signRegionFailoverTicket(params: {
  tenantId: string;
  shardKey: string;
  targetRegion: string;
  signingSecret: string;
}): string {
  const payload = {
    tid: params.tenantId,
    sk: params.shardKey,
    reg: params.targetRegion,
    iat: Math.floor(Date.now() / 1000),
  };
  const encoded = Buffer.from(canonicalJson(payload), "utf8").toString(
    "base64url",
  );
  const sig = createHmac("sha256", params.signingSecret)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyRegionFailoverTicket(
  token: string,
  signingSecret: string,
): { valid: boolean; payload: Record<string, unknown> | null } {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, payload: null };
  }
  const expected = createHmac("sha256", signingSecret)
    .update(parts[0])
    .digest();
  const actual = Buffer.from(parts[1], "base64url");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { valid: false, payload: null };
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(parts[0], "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, payload: null };
  }
}

function serializeF36(row: F36RegionalShardRow) {
  const payload = (row.payloadJson ?? {}) as Record<string, unknown>;
  const routing = computeGeoRoutingTable({
    homeRegion: row.homeRegion,
    replicaRegions: Array.isArray(payload.replicaRegions)
      ? (payload.replicaRegions as string[])
      : [],
    ttfbBudgetMs: row.ttfbBudgetMs,
  });

  return {
    id: row.id,
    tenantId: row.tenantId,
    shardKey: row.shardKey,
    homeRegion: row.homeRegion,
    replicaRegions: Array.isArray(payload.replicaRegions)
      ? payload.replicaRegions
      : routing.replicaRegions,
    replicationMode: row.replicationMode,
    ttfbBudgetMs: row.ttfbBudgetMs,
    slaCompliant:
      typeof payload.slaCompliant === "boolean"
        ? payload.slaCompliant
        : routing.slaCompliant,
    routingDigest:
      typeof payload.routingDigest === "string"
        ? payload.routingDigest
        : routing.routingDigest,
    status: row.status,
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
    source: F36_ROUTE_KEY,
    type: F36_CLOUD_EVENT_TYPE,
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

export function createF36Handlers(
  runtimeOverrides?: Partial<R29Batch8Runtime>,
) {
  const getRuntime = () => getR29Batch8Runtime(runtimeOverrides);

  return {
    async GET(req: Request): Promise<Response> {
      const runtime = getRuntime();
      const requestedTenantId = extractBatch8TenantId(req);
      const auth = await authorizeBatch8Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) return auth.response;

      try {
        const url = new URL(req.url);
        const id = url.searchParams.get("id");
        if (id) {
          const row = await runtime.repos.f36Region.findById(
            auth.principal.tenantId,
            id,
          );
          if (!row) {
            return jsonResponse(
              {
                error: {
                  code: "NOT_FOUND",
                  message: "Regional shard configuration not found.",
                },
              },
              404,
            );
          }
          runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
          return jsonResponse({ item: serializeF36(row) });
        }

        const rows = await runtime.repos.f36Region.listByTenant(
          auth.principal.tenantId,
          100,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          items: rows.map(serializeF36),
          count: rows.length,
        });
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

      const parsed = f36CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid multi-region geo-replication payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch8TenantId(req, input.workspaceId);
      const auth = await authorizeBatch8Request({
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
            F36_ROUTE_KEY,
            idempKey,
          );
          if (cached) {
            return jsonResponse(
              { ...(cached.responseJson as object), idempotentReplay: true },
              cached.responseCode,
            );
          }
        }

        const routingTable = computeGeoRoutingTable({
          homeRegion: input.homeRegion,
          replicaRegions: input.replicaRegions,
          ttfbBudgetMs: input.ttfbBudgetMs,
        });
        const failoverTicket = signRegionFailoverTicket({
          tenantId,
          shardKey: input.shardKey,
          targetRegion:
            routingTable.replicaRegions[0] ?? routingTable.homeRegion,
          signingSecret: runtime.signingSecret,
        });

        const payloadJson = {
          replicaRegions: routingTable.replicaRegions,
          regions: routingTable.regions,
          slaCompliant: routingTable.slaCompliant,
          routingDigest: routingTable.routingDigest,
          metadata: input.metadata ?? {},
        };
        const auditChecksum = sha256Canonical({
          feature: F36_FEATURE_CODE,
          tenantId,
          shardKey: input.shardKey,
          homeRegion: routingTable.homeRegion,
          replicationMode: input.replicationMode,
          ttfbBudgetMs: routingTable.ttfbBudgetMs,
          routingDigest: routingTable.routingDigest,
          status: "active",
        });

        const created = await runtime.repos.f36Region.create({
          tenantId,
          idempotencyKey: idempKey,
          shardKey: input.shardKey,
          homeRegion: routingTable.homeRegion,
          replicationMode: input.replicationMode,
          ttfbBudgetMs: routingTable.ttfbBudgetMs,
          status: "active",
          payloadJson,
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F36_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE",
          payload: {
            shardKey: input.shardKey,
            homeRegion: routingTable.homeRegion,
            replicaRegions: routingTable.replicaRegions,
            replicationMode: input.replicationMode,
            ttfbBudgetMs: routingTable.ttfbBudgetMs,
            slaCompliant: routingTable.slaCompliant,
            routingDigest: routingTable.routingDigest,
            auditChecksum,
          },
        });

        const responsePayload = {
          item: serializeF36(created),
          routingTable,
          failoverTicket,
          event: buildCloudEvent({
            tenantId,
            action: "created",
            entityId: created.id,
            data: {
              shardKey: input.shardKey,
              homeRegion: routingTable.homeRegion,
              replicationMode: input.replicationMode,
              ttfbBudgetMs: routingTable.ttfbBudgetMs,
              slaCompliant: routingTable.slaCompliant,
              routingDigest: routingTable.routingDigest,
            },
          }),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId,
            routeKey: F36_ROUTE_KEY,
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
                message: "Regional shard configuration not found.",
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

      const parsed = f36UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid multi-region geo-replication update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch8TenantId(req, input.workspaceId);
      const auth = await authorizeBatch8Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const existing = await runtime.repos.f36Region.findById(
          tenantId,
          input.id,
        );
        if (!existing) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Regional shard configuration not found.",
              },
            },
            404,
          );
        }

        const existingPayload = (existing.payloadJson ?? {}) as Record<
          string,
          unknown
        >;
        const nextReplicaRegions =
          input.replicaRegions ??
          (Array.isArray(existingPayload.replicaRegions)
            ? (existingPayload.replicaRegions as string[])
            : []);
        const nextReplicationMode =
          input.replicationMode ?? existing.replicationMode;
        const nextTtfbBudgetMs = input.ttfbBudgetMs ?? existing.ttfbBudgetMs;
        const nextStatus = input.status ?? existing.status;

        const routingTable = computeGeoRoutingTable({
          homeRegion: existing.homeRegion,
          replicaRegions: nextReplicaRegions,
          ttfbBudgetMs: nextTtfbBudgetMs,
        });

        const nextPayload = {
          ...existingPayload,
          replicaRegions: routingTable.replicaRegions,
          regions: routingTable.regions,
          slaCompliant: routingTable.slaCompliant,
          routingDigest: routingTable.routingDigest,
          metadata: input.metadata ?? existingPayload.metadata ?? {},
        };

        const auditChecksum = sha256Canonical({
          feature: F36_FEATURE_CODE,
          tenantId,
          id: existing.id,
          shardKey: existing.shardKey,
          homeRegion: existing.homeRegion,
          replicationMode: nextReplicationMode,
          ttfbBudgetMs: nextTtfbBudgetMs,
          routingDigest: routingTable.routingDigest,
          status: nextStatus,
          version: input.expectedVersion + 1,
        });

        const updated = await runtime.repos.f36Region.updateOptimistic({
          tenantId,
          id: input.id,
          expectedVersion: input.expectedVersion,
          data: {
            replicationMode: nextReplicationMode,
            ttfbBudgetMs: nextTtfbBudgetMs,
            status: nextStatus,
            payloadJson: nextPayload,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F36_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE",
          payload: {
            replicationMode: nextReplicationMode,
            ttfbBudgetMs: nextTtfbBudgetMs,
            replicaRegions: routingTable.replicaRegions,
            slaCompliant: routingTable.slaCompliant,
            routingDigest: routingTable.routingDigest,
            status: nextStatus,
            auditChecksum,
          },
        });

        runtime.circuitBreaker.recordSuccess(tenantId);
        return jsonResponse({
          item: serializeF36(updated),
          routingTable,
          event: buildCloudEvent({
            tenantId,
            action: "updated",
            entityId: updated.id,
            data: {
              replicationMode: nextReplicationMode,
              ttfbBudgetMs: nextTtfbBudgetMs,
              slaCompliant: routingTable.slaCompliant,
              routingDigest: routingTable.routingDigest,
              status: nextStatus,
            },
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
                message: "Regional shard configuration not found.",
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

      const parsed = f36DeleteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid multi-region geo-replication delete payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const input = parsed.data;
      const requestedTenantId = extractBatch8TenantId(req, input.workspaceId);
      const auth = await authorizeBatch8Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) return auth.response;

      const tenantId = auth.principal.tenantId;
      try {
        const deleted = await runtime.repos.f36Region.deleteById(
          tenantId,
          input.id,
        );
        if (!deleted) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Regional shard configuration not found.",
              },
            },
            404,
          );
        }

        await runtime.repos.auditLedger.append({
          tenantId,
          featureCode: F36_FEATURE_CODE,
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
                message: "Regional shard configuration not found.",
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
