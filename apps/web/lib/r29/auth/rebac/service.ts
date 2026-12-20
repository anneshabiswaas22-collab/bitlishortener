import { z } from "zod";
import {
  authorizeBatch2Request,
  extractBatch2TenantId,
  getR29Batch2Runtime,
  type R29Batch2Runtime,
} from "@/lib/r29/batch2/composition-root";
import type { F09RebacRow } from "@/lib/r29/batch2/prisma-repositories";
import {
  EntityNotFoundError,
  OptimisticLockConflictError,
} from "@/lib/r29/shared/prisma-repositories";
import {
  buildCloudEventEnvelope,
  sha256Canonical,
} from "@/lib/r29/shared/resilience";

export const F09_FEATURE_CODE = "R29-F09";
export const F09_ROUTE_KEY =
  "/api/v2/bitlishortener/r22-authzed-rebac-tenant-isolation";
export const F09_EVENT_TYPE =
  "com.meridian.r29.r22_authzed_rebac_tenant_isolation.v1";

export const f09CreateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  namespace: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9_/-]+$/),
  objectId: z.string().min(1).max(128),
  relation: z.enum(["owner", "editor", "viewer", "member", "admin"]),
  subjectId: z.string().min(1).max(128),
  decision: z.enum(["allow", "deny"]).default("allow"),
  status: z.enum(["active", "suspended", "revoked"]).default("active"),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const f09UpdateSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  decision: z.enum(["allow", "deny"]).optional(),
  status: z.enum(["active", "suspended", "revoked"]).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const RELATION_HIERARCHY: Record<string, string[]> = {
  owner: ["owner", "admin", "editor", "member", "viewer"],
  admin: ["admin", "editor", "member", "viewer"],
  editor: ["editor", "member", "viewer"],
  member: ["member", "viewer"],
  viewer: ["viewer"],
};

export interface RebacCheckResult {
  allowed: boolean;
  reason: string;
  checkedTuples: number;
}

export function evaluateRebacAccess(params: {
  tuples: F09RebacRow[];
  tenantId: string;
  namespace: string;
  objectId: string;
  requiredRelation: string;
  subjectId: string;
}): RebacCheckResult {
  const scoped = params.tuples.filter(
    (t) =>
      t.tenantId === params.tenantId &&
      t.status === "active" &&
      t.namespace === params.namespace &&
      t.objectId === params.objectId &&
      t.subjectId === params.subjectId,
  );

  if (scoped.length === 0) {
    return {
      allowed: false,
      reason: "FAIL_CLOSED_NO_MATCHING_TUPLE",
      checkedTuples: 0,
    };
  }

  for (const tuple of scoped) {
    const implied = RELATION_HIERARCHY[tuple.relation] || [tuple.relation];
    if (
      tuple.decision === "deny" &&
      implied.includes(params.requiredRelation)
    ) {
      return {
        allowed: false,
        reason: "EXPLICIT_DENY_TUPLE",
        checkedTuples: scoped.length,
      };
    }
  }

  for (const tuple of scoped) {
    const implied = RELATION_HIERARCHY[tuple.relation] || [tuple.relation];
    if (
      tuple.decision === "allow" &&
      implied.includes(params.requiredRelation)
    ) {
      return {
        allowed: true,
        reason: `ALLOW_VIA_${tuple.relation.toUpperCase()}`,
        checkedTuples: scoped.length,
      };
    }
  }

  return {
    allowed: false,
    reason: "INSUFFICIENT_RELATION",
    checkedTuples: scoped.length,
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

function serializeF09(row: F09RebacRow) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    namespace: row.namespace,
    objectId: row.objectId,
    relation: row.relation,
    subjectId: row.subjectId,
    decision: row.decision,
    status: row.status,
    auditChecksum: row.auditChecksum,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createF09Handlers(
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
        const items = await runtime.repos.f09.listByTenant(
          auth.principal.tenantId,
        );
        const url = new URL(req.url);
        const checkNs = url.searchParams.get("checkNamespace");
        const checkObj = url.searchParams.get("checkObjectId");
        const checkRel = url.searchParams.get("checkRelation");
        const checkSub = url.searchParams.get("checkSubjectId");

        const checkResult =
          checkNs && checkObj && checkRel && checkSub
            ? evaluateRebacAccess({
                tuples: items,
                tenantId: auth.principal.tenantId,
                namespace: checkNs,
                objectId: checkObj,
                requiredRelation: checkRel,
                subjectId: checkSub,
              })
            : null;

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          feature: F09_FEATURE_CODE,
          items: items.map(serializeF09),
          ...(checkResult ? { check: checkResult } : {}),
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

      const parsed = f09CreateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F09 ReBAC tuple payload.",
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
          F09_ROUTE_KEY,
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
        const auditChecksum = sha256Canonical({
          tenantId: auth.principal.tenantId,
          namespace: parsed.data.namespace,
          objectId: parsed.data.objectId,
          relation: parsed.data.relation,
          subjectId: parsed.data.subjectId,
          decision: parsed.data.decision,
          status: parsed.data.status,
        });

        const created = await runtime.repos.f09.create({
          tenantId: auth.principal.tenantId,
          idempotencyKey: idempKey,
          namespace: parsed.data.namespace,
          objectId: parsed.data.objectId,
          relation: parsed.data.relation,
          subjectId: parsed.data.subjectId,
          decision: parsed.data.decision,
          status: parsed.data.status,
          payloadJson: { metadata: parsed.data.metadata ?? {} },
          auditChecksum,
          version: 1,
          createdBy: auth.principal.actorId,
          updatedBy: auth.principal.actorId,
        });

        const ledger = await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F09_FEATURE_CODE,
          entityId: created.id,
          actorId: auth.principal.actorId,
          action: "UPSERT_REBAC_TUPLE",
          payload: {
            namespace: created.namespace,
            objectId: created.objectId,
            relation: created.relation,
            subjectId: created.subjectId,
            decision: created.decision,
            auditChecksum,
          },
        });

        const event = buildCloudEventEnvelope({
          type: F09_EVENT_TYPE,
          source: F09_ROUTE_KEY,
          subject: created.id,
          tenantId: auth.principal.tenantId,
          signingSecret: runtime.signingSecret,
          data: {
            id: created.id,
            namespace: created.namespace,
            relation: created.relation,
            decision: created.decision,
            ledgerHash: ledger.entryHash,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);

        const responseBody = {
          feature: F09_FEATURE_CODE,
          item: serializeF09(created),
          event,
          latencyMs: Math.max(0, Date.now() - startedAt),
        };

        if (idempKey) {
          await runtime.repos.idempotency.save({
            tenantId: auth.principal.tenantId,
            routeKey: F09_ROUTE_KEY,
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

      const parsed = f09UpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid R29-F09 update payload.",
              issues: parsed.error.issues,
            },
          },
          400,
        );
      }

      try {
        const current = await runtime.repos.f09.findById(
          auth.principal.tenantId,
          parsed.data.id,
        );
        if (!current) {
          throw new EntityNotFoundError();
        }

        const nextDecision = parsed.data.decision ?? current.decision;
        const nextStatus = parsed.data.status ?? current.status;
        const auditChecksum = sha256Canonical({
          tenantId: auth.principal.tenantId,
          id: current.id,
          decision: nextDecision,
          status: nextStatus,
          version: current.version + 1,
        });

        const updated = await runtime.repos.f09.updateOptimistic({
          tenantId: auth.principal.tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          data: {
            decision: nextDecision,
            status: nextStatus,
            auditChecksum,
            updatedBy: auth.principal.actorId,
          },
        });

        await runtime.repos.auditLedger.append({
          tenantId: auth.principal.tenantId,
          featureCode: F09_FEATURE_CODE,
          entityId: updated.id,
          actorId: auth.principal.actorId,
          action: "UPDATE_REBAC_TUPLE",
          payload: {
            decision: updated.decision,
            status: updated.status,
            version: updated.version,
          },
        });

        runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
        return jsonResponse({
          feature: F09_FEATURE_CODE,
          item: serializeF09(updated),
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

      const deleted = await runtime.repos.f09.deleteById(
        auth.principal.tenantId,
        id,
      );
      if (!deleted) {
        return jsonResponse(
          { error: { code: "NOT_FOUND", message: "ReBAC tuple not found." } },
          404,
        );
      }

      await runtime.repos.auditLedger.append({
        tenantId: auth.principal.tenantId,
        featureCode: F09_FEATURE_CODE,
        entityId: id,
        actorId: auth.principal.actorId,
        action: "DELETE_REBAC_TUPLE",
        payload: { deleted: true },
      });

      runtime.circuitBreaker.recordSuccess(auth.principal.tenantId);
      return jsonResponse({ feature: F09_FEATURE_CODE, deleted: true, id });
    },
  };
}
