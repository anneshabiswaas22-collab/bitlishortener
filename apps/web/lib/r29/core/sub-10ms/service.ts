import { z } from "zod";
import {
  authorizeR29Request,
  extractRequestedTenantId,
  getR29Batch1Runtime,
  type R29Batch1Runtime,
} from "@/lib/r29/shared/composition-root";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
  type F01StateRow,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  createSseStream,
  sha256Canonical,
  validateDagKahn,
  type DagEdge,
  type DagNode,
} from "@/lib/r29/shared/resilience";

export const F01_FEATURE_CODE = "R29-F01";
export const F01_ROUTE_KEY =
  "/api/v2/bitlishortener/sub-10ms-global-edge-link-redirects";
export const F01_EVENT_TYPE =
  "com.meridian.r29.sub_10ms_global_edge_link_redirects.v1";

const dagNodeSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum([
    "geo_route",
    "ab_split",
    "device_match",
    "header_rule",
    "target",
  ]),
  weight: z.number().min(0).max(100).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

const dagEdgeSchema = z.object({
  from: z.string().min(1).max(64),
  to: z.string().min(1).max(64),
});

export const f01CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  name: z.string().min(1).max(160),
  edgeSlug: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9/_-]+$/),
  destinationUrl: z.string().url(),
  dagNodes: z.array(dagNodeSchema).min(1).max(64),
  dagEdges: z.array(dagEdgeSchema).max(256).default([]),
  status: z.enum(["active", "paused", "canary"]).default("active"),
});

export const f01UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  name: z.string().min(1).max(160).optional(),
  destinationUrl: z.string().url().optional(),
  dagNodes: z.array(dagNodeSchema).min(1).max(64).optional(),
  dagEdges: z.array(dagEdgeSchema).max(256).optional(),
  status: z.enum(["active", "paused", "canary"]).optional(),
});

export interface CompiledRedirectPlan {
  topologicalOrder: string[];
  compiledAstHash: string;
  checkpointDigest: string;
}

export function compileEdgeRedirectStateMachine(params: {
  tenantId: string;
  edgeSlug: string;
  destinationUrl: string;
  dagNodes: DagNode[];
  dagEdges: DagEdge[];
}): { ok: true; plan: CompiledRedirectPlan } | { ok: false; error: string } {
  const dag = validateDagKahn(params.dagNodes, params.dagEdges, 64, 256);
  if (!dag.valid) {
    return { ok: false, error: dag.error || "Invalid redirect DAG." };
  }

  const compiledAstHash = sha256Canonical({
    order: dag.topologicalOrder,
    nodes: params.dagNodes,
    edges: params.dagEdges,
  });

  const checkpointDigest = sha256Canonical({
    tenantId: params.tenantId,
    edgeSlug: params.edgeSlug,
    destinationUrl: params.destinationUrl,
    compiledAstHash,
  });

  return {
    ok: true,
    plan: {
      topologicalOrder: dag.topologicalOrder,
      compiledAstHash,
      checkpointDigest,
    },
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

function serializeF01(row: F01StateRow) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    edgeSlug: row.edgeSlug,
    destinationUrl: row.destinationUrl,
    dagNodes: row.dagNodesJson,
    dagEdges: row.dagEdgesJson,
    compiledAstHash: row.compiledAstHash,
    checkpointDigest: row.checkpointDigest,
    status: row.status,
    lastLatencyMs: row.lastLatencyMs,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createF01Handlers(
  runtimeProvider: () => R29Batch1Runtime = () => getR29Batch1Runtime(),
) {
  return {
    async GET(req: Request): Promise<Response> {
      const startedAt = Date.now();
      const runtime = runtimeProvider();
      const requestedTenantId = extractRequestedTenantId(req);
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "read",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const url = new URL(req.url);
      const streamRequested =
        url.searchParams.get("stream") === "1" ||
        (req.headers.get("accept") || "").includes("text/event-stream");

      try {
        const items = await runtime.repos.f01.listByTenant(
          auth.principal.tenantId,
        );
        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        const latencyMs = Math.max(0, Date.now() - startedAt);

        if (streamRequested) {
          const events = [
            {
              event: "checkpoint",
              id: `f01-${Date.now()}`,
              data: {
                feature: F01_FEATURE_CODE,
                tenantId: auth.principal.tenantId,
                count: items.length,
                latencyMs,
                circuitState: runtime.circuitBreaker.getState(
                  auth.principal.tenantId,
                ),
              },
            },
            ...items.map((item) => ({
              event: "redirect_rule",
              id: item.id,
              data: serializeF01(item),
            })),
          ];
          return new Response(createSseStream(events), {
            status: 200,
            headers: {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-store",
              Connection: "keep-alive",
            },
          });
        }

        return jsonResponse({
          feature: F01_FEATURE_CODE,
          items: items.map(serializeF01),
          latencyMs,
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
      const requestedTenantId = extractRequestedTenantId(req, bodyTenant);
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f01CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F01 payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      const idempKey = req.headers.get("idempotency-key")?.trim();
      const requestHash = sha256Canonical(parsed.data);
      if (idempKey) {
        const existing = await runtime.repos.idempotency.find(
          auth.principal.tenantId,
          F01_ROUTE_KEY,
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

      const compiled = compileEdgeRedirectStateMachine({
        tenantId: auth.principal.tenantId,
        edgeSlug: parsed.data.edgeSlug,
        destinationUrl: parsed.data.destinationUrl,
        dagNodes: parsed.data.dagNodes,
        dagEdges: parsed.data.dagEdges,
      });
      if (!compiled.ok) {
        return jsonResponse(
          {
            error: {
              code: "DAG_VALIDATION_FAILED",
              message: compiled.error,
            },
          },
          400,
        );
      }

      try {
        const latencyMs = Math.max(0, Date.now() - startedAt);
        const created = await runtime.repos.f01.create({
          tenantId: auth.principal.tenantId,
          name: parsed.data.name,
          edgeSlug: parsed.data.edgeSlug,
          destinationUrl: parsed.data.destinationUrl,
          dagNodesJson: parsed.data.dagNodes,
          dagEdgesJson: parsed.data.dagEdges,
          compiledAstHash: compiled.plan.compiledAstHash,
          checkpointDigest: compiled.plan.checkpointDigest,
          status: parsed.data.status,
          lastLatencyMs: latencyMs,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const ledgerEntry = await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F01_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "CREATE_EDGE_REDIRECT",
          payload: {
            edgeSlug: created.edgeSlug,
            compiledAstHash: created.compiledAstHash,
            checkpointDigest: created.checkpointDigest,
          },
        });

        const event = buildCloudEventEnvelope({
          type: F01_EVENT_TYPE,
          source: F01_ROUTE_KEY,
          subject: created.id,
          tenantId: auth.principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            edgeSlug: created.edgeSlug,
            topologicalOrder: compiled.plan.topologicalOrder,
            checkpointDigest: created.checkpointDigest,
            ledgerHash: ledgerEntry.entryHash,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);

        const responseBody = {
          feature: F01_FEATURE_CODE,
          item: serializeF01(created),
          topologicalOrder: compiled.plan.topologicalOrder,
          event,
          latencyMs,
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: auth.principal.tenantId,
            routeKey: F01_ROUTE_KEY,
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
      const requestedTenantId = extractRequestedTenantId(req, bodyTenant);
      const auth = await authorizeR29Request({
        req,
        requestedTenantId,
        requiredAction: "write",
        runtime,
      });
      if (!auth.ok) {
        return auth.response;
      }

      const parsed = f01UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F01 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      try {
        const current = await runtime.repos.f01.findById(
          auth.principal.tenantId,
          parsed.data.id,
        );
        if (!current) {
          throw new EntityNotFoundError();
        }

        const nextNodes = (parsed.data.dagNodes ??
          current.dagNodesJson) as DagNode[];
        const nextEdges = (parsed.data.dagEdges ??
          current.dagEdgesJson) as DagEdge[];
        const nextDest = parsed.data.destinationUrl ?? current.destinationUrl;

        const compiled = compileEdgeRedirectStateMachine({
          tenantId: auth.principal.tenantId,
          edgeSlug: current.edgeSlug,
          destinationUrl: nextDest,
          dagNodes: nextNodes,
          dagEdges: nextEdges,
        });
        if (!compiled.ok) {
          return jsonResponse(
            {
              error: {
                code: "DAG_VALIDATION_FAILED",
                message: compiled.error,
              },
            },
            400,
          );
        }

        const latencyMs = Math.max(0, Date.now() - startedAt);
        const updated = await runtime.repos.f01.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            name: parsed.data.name ?? current.name,
            destinationUrl: nextDest,
            dagNodesJson: nextNodes,
            dagEdgesJson: nextEdges,
            compiledAstHash: compiled.plan.compiledAstHash,
            checkpointDigest: compiled.plan.checkpointDigest,
            status: parsed.data.status ?? current.status,
            lastLatencyMs: latencyMs,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F01_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE_EDGE_REDIRECT",
          payload: {
            version: updated.version,
            status: updated.status,
            checkpointDigest: updated.checkpointDigest,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);

        return jsonResponse({
          feature: F01_FEATURE_CODE,
          item: serializeF01(updated),
          latencyMs,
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
      const requestedTenantId = extractRequestedTenantId(req);
      const auth = await authorizeR29Request({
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

      const deleted = await runtime.repos.f01.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "Edge redirect not found." } },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: F01_FEATURE_CODE,
        entityId: id,
        actorId: auth.principal.actorId,
        action: "DELETE_EDGE_REDIRECT",
        payload: { deleted: true },
      });

      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse({ feature: F01_FEATURE_CODE, deleted: true, id });
    },
  };
}
