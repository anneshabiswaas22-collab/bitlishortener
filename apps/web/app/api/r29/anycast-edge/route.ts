import { z } from "zod";
import {
  computeCookieLessEdgeLogHash,
  evaluateAnycastRedirect,
  signCachePurgeToken,
  verifyCachePurgeToken,
} from "@/lib/r29/anycast-edge/service";
import {
  authorizeBatch9Request,
  extractBatch9TenantId,
  getR29Batch9Runtime,
  type R29Batch9Runtime,
} from "@/lib/r29/batch9/composition-root";
import type { F41AnycastEdgeCacheRow } from "@/lib/r29/batch9/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  createSseProgressResponse,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const dynamic = "force-dynamic";

const ROUTE_KEY = "r29.f41.anycast-edge";
const FEATURE_CODE = "R29-F41";

const CreateAnycastRouteSchema = z.object({
  tenantId: z.string().trim().min(1).max(128).optional(),
  workspaceId: z.string().trim().min(1).max(128).optional(),
  routeKey: z.string().trim().min(1).max(160),
  originUrl: z.string().url().max(2048),
  popRegion: z.string().trim().min(2).max(64).default("global-anycast"),
  rttBudgetMs: z.number().finite().positive().max(500).default(12),
  swrTtlSeconds: z.number().int().min(0).max(86_400).default(300),
  status: z.enum(["active", "paused", "draining"]).default("active"),
  cacheHit: z.boolean().default(true),
  observedRttMs: z.number().finite().min(0).max(5_000).default(8),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const PatchAnycastRouteSchema = z.object({
  id: z.string().trim().min(1).max(128),
  tenantId: z.string().trim().min(1).max(128).optional(),
  workspaceId: z.string().trim().min(1).max(128).optional(),
  expectedVersion: z.number().int().positive(),
  originUrl: z.string().url().max(2048).optional(),
  popRegion: z.string().trim().min(2).max(64).optional(),
  rttBudgetMs: z.number().finite().positive().max(500).optional(),
  swrTtlSeconds: z.number().int().min(0).max(86_400).optional(),
  status: z.enum(["active", "paused", "draining"]).optional(),
  cacheHit: z.boolean().optional(),
  observedRttMs: z.number().finite().min(0).max(5_000).optional(),
  purgeToken: z.string().trim().min(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  });
}

function getIdempotencyKey(req: Request): string {
  return (
    req.headers.get("Idempotency-Key") ??
    req.headers.get("idempotency-key") ??
    ""
  ).trim();
}

function formatRecord(
  row: F41AnycastEdgeCacheRow,
  signingSecret: string,
): Record<string, unknown> {
  return {
    id: row.id,
    tenantId: row.tenantId,
    routeKey: row.routeKey,
    originUrl: row.originUrl,
    popRegion: row.popRegion,
    rttBudgetMs: row.rttBudgetMs,
    swrTtlSeconds: row.swrTtlSeconds,
    status: row.status,
    payloadJson: row.payloadJson,
    auditChecksum: row.auditChecksum,
    version: row.version,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    purgeTokenPreview: signCachePurgeToken(
      row.tenantId,
      row.routeKey,
      signingSecret,
    ).slice(0, 12),
  };
}

export interface F41RouteHandlers {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  PATCH: (req: Request) => Promise<Response>;
  DELETE: (req: Request) => Promise<Response>;
}

export function createF41Handlers(
  runtimeProvider: () => R29Batch9Runtime = () => getR29Batch9Runtime(),
): F41RouteHandlers {
  async function GET(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const requestedTenantId = extractBatch9TenantId(req);
    const auth = await authorizeBatch9Request({
      req,
      requestedTenantId,
      requiredAction: "read",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { tenantId } = auth.principal;
    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim();
    const wantsSse = url.searchParams.get("stream") === "sse";

    try {
      if (id) {
        const record = await runtime.repos.f41Anycast.findById(tenantId, id);
        if (!record) {
          return jsonResponse(
            {
              error: {
                code: "NOT_FOUND",
                message: "Anycast edge route not found in tenant scope.",
              },
            },
            404,
          );
        }
        const evaluation = evaluateAnycastRedirect(
          {
            routeKey: record.routeKey,
            originUrl: record.originUrl,
            popRegion: record.popRegion,
            rttBudgetMs: record.rttBudgetMs,
            swrTtlSeconds: record.swrTtlSeconds,
          },
          {
            cacheHit: url.searchParams.get("cacheHit") !== "false",
            observedRttMs: Number(url.searchParams.get("observedRttMs") ?? "8"),
          },
        );

        runtime.circuitBreaker.recordSuccess(tenantId);
        if (wantsSse) {
          return createSseProgressResponse([
            {
              event: "route",
              id: record.id,
              data: {
                route: formatRecord(record, runtime.signingSecret),
                evaluation,
              },
            },
            { event: "done", data: { count: 1 } },
          ]);
        }

        return jsonResponse({
          data: formatRecord(record, runtime.signingSecret),
          evaluation,
        });
      }

      const limitParam = Number(url.searchParams.get("limit") ?? "50");
      const limit =
        Number.isFinite(limitParam) && limitParam > 0
          ? Math.min(Math.trunc(limitParam), 200)
          : 50;
      const rows = await runtime.repos.f41Anycast.listByTenant(tenantId, limit);
      runtime.circuitBreaker.recordSuccess(tenantId);

      if (wantsSse) {
        const events = rows.map((row) => ({
          event: "route",
          id: row.id,
          data: formatRecord(row, runtime.signingSecret),
        }));
        events.push({
          event: "done",
          id: "complete",
          data: { count: rows.length } as Record<string, unknown>,
        });
        return createSseProgressResponse(events);
      }

      return jsonResponse({
        data: rows.map((row) => formatRecord(row, runtime.signingSecret)),
        count: rows.length,
      });
    } catch (error) {
      runtime.circuitBreaker.recordFailure(tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message:
              error instanceof Error
                ? error.message
                : "Failed to load anycast edge routes.",
          },
        },
        500,
      );
    }
  }

  async function POST(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      );
    }

    const parsed = CreateAnycastRouteSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid anycast edge route payload.",
            issues: parsed.error.issues,
          },
        },
        400,
      );
    }

    const input = parsed.data;
    const requestedTenantId = extractBatch9TenantId(
      req,
      input.tenantId ?? input.workspaceId,
    );
    const auth = await authorizeBatch9Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { tenantId, actorId } = auth.principal;
    const idempKey = getIdempotencyKey(req);
    const requestHash = sha256Canonical({
      method: "POST",
      route: ROUTE_KEY,
      input,
    });

    try {
      if (idempKey) {
        const existingIdemp = await runtime.repos.idempotency.find(
          tenantId,
          ROUTE_KEY,
          idempKey,
        );
        if (existingIdemp) {
          if (existingIdemp.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_KEY_REUSED",
                  message:
                    "Idempotency-Key was already used with a different payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(
            existingIdemp.responseJson,
            existingIdemp.responseCode,
            {
              "X-Idempotency-Replay": "true",
            },
          );
        }
      }

      const evaluation = evaluateAnycastRedirect(
        {
          routeKey: input.routeKey,
          originUrl: input.originUrl,
          popRegion: input.popRegion,
          rttBudgetMs: input.rttBudgetMs,
          swrTtlSeconds: input.swrTtlSeconds,
        },
        {
          cacheHit: input.cacheHit,
          observedRttMs: input.observedRttMs,
        },
      );

      const edgeLogHash = computeCookieLessEdgeLogHash({
        tenantId,
        routeKey: input.routeKey,
        popRegion: input.popRegion,
        cacheMode: evaluation.cacheMode,
        observedRttMs: input.observedRttMs,
        statusCode: 302,
      });

      const purgeToken = signCachePurgeToken(
        tenantId,
        input.routeKey,
        runtime.signingSecret,
      );

      const payloadJson = {
        ...(input.metadata ?? {}),
        evaluation,
        edgeLogHash,
      };

      const auditChecksum = sha256Canonical({
        tenantId,
        routeKey: input.routeKey,
        originUrl: input.originUrl,
        popRegion: input.popRegion,
        rttBudgetMs: input.rttBudgetMs,
        swrTtlSeconds: input.swrTtlSeconds,
        status: input.status,
        edgeLogHash,
      });

      const created = await runtime.repos.f41Anycast.create({
        tenantId,
        idempotencyKey: idempKey || null,
        routeKey: input.routeKey,
        originUrl: input.originUrl,
        popRegion: input.popRegion,
        rttBudgetMs: input.rttBudgetMs,
        swrTtlSeconds: input.swrTtlSeconds,
        status: input.status,
        payloadJson,
        auditChecksum,
        version: 1,
        createdBy: actorId,
        updatedBy: actorId,
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: FEATURE_CODE,
        entityId: created.id,
        actorId,
        action: "create",
        payload: {
          routeKey: created.routeKey,
          popRegion: created.popRegion,
          rttBudgetMs: created.rttBudgetMs,
          edgeLogHash,
          auditChecksum,
        },
      });

      const responseBody = {
        data: formatRecord(created, runtime.signingSecret),
        evaluation,
        edgeLogHash,
        purgeToken,
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: ROUTE_KEY,
          idempKey,
          requestHash,
          responseCode: 201,
          responseJson: responseBody,
        });
      }

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse(responseBody, 201, {
        "Cache-Control": evaluation.cacheControlHeader,
      });
    } catch (error) {
      runtime.circuitBreaker.recordFailure(tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message:
              error instanceof Error
                ? error.message
                : "Failed to create anycast edge route.",
          },
        },
        500,
      );
    }
  }

  async function PATCH(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return jsonResponse(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON.",
          },
        },
        400,
      );
    }

    const parsed = PatchAnycastRouteSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid anycast edge route update payload.",
            issues: parsed.error.issues,
          },
        },
        400,
      );
    }

    const input = parsed.data;
    const requestedTenantId = extractBatch9TenantId(
      req,
      input.tenantId ?? input.workspaceId,
    );
    const auth = await authorizeBatch9Request({
      req,
      requestedTenantId,
      requiredAction: "write",
      runtime,
    });
    if (!auth.ok) {
      return auth.response;
    }

    const { tenantId, actorId } = auth.principal;
    const idempKey = getIdempotencyKey(req);
    const requestHash = sha256Canonical({
      method: "PATCH",
      route: ROUTE_KEY,
      input,
    });

    try {
      if (idempKey) {
        const existingIdemp = await runtime.repos.idempotency.find(
          tenantId,
          `${ROUTE_KEY}:patch`,
          idempKey,
        );
        if (existingIdemp) {
          if (existingIdemp.requestHash !== requestHash) {
            return jsonResponse(
              {
                error: {
                  code: "IDEMPOTENCY_KEY_REUSED",
                  message:
                    "Idempotency-Key was already used with a different payload.",
                },
              },
              409,
            );
          }
          return jsonResponse(
            existingIdemp.responseJson,
            existingIdemp.responseCode,
            {
              "X-Idempotency-Replay": "true",
            },
          );
        }
      }

      const existing = await runtime.repos.f41Anycast.findById(
        tenantId,
        input.id,
      );
      if (!existing) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Anycast edge route not found in tenant scope.",
            },
          },
          404,
        );
      }

      if (input.purgeToken !== undefined) {
        const validToken = verifyCachePurgeToken(
          tenantId,
          existing.routeKey,
          input.purgeToken,
          runtime.signingSecret,
        );
        if (!validToken) {
          return jsonResponse(
            {
              error: {
                code: "INVALID_PURGE_TOKEN",
                message: "Cache purge token failed verification.",
              },
            },
            403,
          );
        }
      }

      const nextOriginUrl = input.originUrl ?? existing.originUrl;
      const nextPopRegion = input.popRegion ?? existing.popRegion;
      const nextRttBudgetMs = input.rttBudgetMs ?? existing.rttBudgetMs;
      const nextSwrTtlSeconds = input.swrTtlSeconds ?? existing.swrTtlSeconds;
      const nextStatus = input.status ?? existing.status;

      const evaluation = evaluateAnycastRedirect(
        {
          routeKey: existing.routeKey,
          originUrl: nextOriginUrl,
          popRegion: nextPopRegion,
          rttBudgetMs: nextRttBudgetMs,
          swrTtlSeconds: nextSwrTtlSeconds,
        },
        {
          cacheHit: input.cacheHit ?? true,
          observedRttMs: input.observedRttMs ?? Math.min(8, nextRttBudgetMs),
        },
      );

      const edgeLogHash = computeCookieLessEdgeLogHash({
        tenantId,
        routeKey: existing.routeKey,
        popRegion: nextPopRegion,
        cacheMode: evaluation.cacheMode,
        observedRttMs: input.observedRttMs ?? Math.min(8, nextRttBudgetMs),
        statusCode: 302,
      });

      const auditChecksum = sha256Canonical({
        tenantId,
        id: existing.id,
        expectedVersion: input.expectedVersion,
        originUrl: nextOriginUrl,
        popRegion: nextPopRegion,
        rttBudgetMs: nextRttBudgetMs,
        swrTtlSeconds: nextSwrTtlSeconds,
        status: nextStatus,
        edgeLogHash,
      });

      const existingPayload =
        existing.payloadJson && typeof existing.payloadJson === "object"
          ? (existing.payloadJson as Record<string, unknown>)
          : {};

      const updated = await runtime.repos.f41Anycast.updateOptimistic({
        tenantId,
        id: input.id,
        expectedVersion: input.expectedVersion,
        data: {
          originUrl: nextOriginUrl,
          popRegion: nextPopRegion,
          rttBudgetMs: nextRttBudgetMs,
          swrTtlSeconds: nextSwrTtlSeconds,
          status: nextStatus,
          payloadJson: {
            ...existingPayload,
            ...(input.metadata ?? {}),
            evaluation,
            edgeLogHash,
            purged: Boolean(input.purgeToken),
          },
          auditChecksum,
          updatedBy: actorId,
        },
      });

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: FEATURE_CODE,
        entityId: updated.id,
        actorId,
        action: input.purgeToken ? "update_and_purge" : "update",
        payload: {
          previousVersion: input.expectedVersion,
          nextVersion: updated.version,
          popRegion: updated.popRegion,
          rttBudgetMs: updated.rttBudgetMs,
          edgeLogHash,
          auditChecksum,
        },
      });

      const responseBody = {
        data: formatRecord(updated, runtime.signingSecret),
        evaluation,
        edgeLogHash,
        purged: Boolean(input.purgeToken),
      };

      if (idempKey) {
        await runtime.repos.idempotency.save({
          tenantId,
          routeKey: `${ROUTE_KEY}:patch`,
          idempKey,
          requestHash,
          responseCode: 200,
          responseJson: responseBody,
        });
      }

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse(responseBody, 200, {
        "Cache-Control": evaluation.cacheControlHeader,
      });
    } catch (error) {
      if (error instanceof EntityNotFoundError) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: error.message } },
          404,
        );
      }
      if (error instanceof OptimisticLockConflictError) {
        return jsonResponse(
          { error: { code: "VERSION_CONFLICT", message: error.message } },
          409,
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
                : "Failed to update anycast edge route.",
          },
        },
        500,
      );
    }
  }

  async function DELETE(req: Request): Promise<Response> {
    const runtime = runtimeProvider();
    const url = new URL(req.url);
    const id = url.searchParams.get("id")?.trim();
    const requestedTenantId = extractBatch9TenantId(req);

    const auth = await authorizeBatch9Request({
      req,
      requestedTenantId,
      requiredAction: "admin",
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
            message: "Query parameter 'id' is required.",
          },
        },
        400,
      );
    }

    const { tenantId, actorId } = auth.principal;
    try {
      const deleted = await runtime.repos.f41Anycast.deleteById(tenantId, id);
      if (!deleted) {
        return jsonResponse(
          {
            error: {
              code: "NOT_FOUND",
              message: "Anycast edge route not found in tenant scope.",
            },
          },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId,
        featureCode: FEATURE_CODE,
        entityId: id,
        actorId,
        action: "delete",
        payload: { id },
      });

      runtime.circuitBreaker.recordSuccess(tenantId);
      return jsonResponse({ deleted: true, id }, 200);
    } catch (error) {
      runtime.circuitBreaker.recordFailure(tenantId);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message:
              error instanceof Error
                ? error.message
                : "Failed to delete anycast edge route.",
          },
        },
        500,
      );
    }
  }

  return { GET, POST, PATCH, DELETE };
}

export async function GET(req: Request): Promise<Response> {
  return createF41Handlers().GET(req);
}

export async function POST(req: Request): Promise<Response> {
  return createF41Handlers().POST(req);
}

export async function PATCH(req: Request): Promise<Response> {
  return createF41Handlers().PATCH(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return createF41Handlers().DELETE(req);
}
